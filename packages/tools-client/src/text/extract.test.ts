/**
 * The shared text read — FR-123 to FR-125, and the interface FR-122 and FR-301 depend on.
 *
 * Against the real pdf.js wherever the behaviour is pdf.js's: positions, faces, and the three
 * ways a document fails to open. The seam is used only for what a real document cannot be made
 * to do on demand — run out of memory, or be cancelled mid-read.
 */

import { describe, expect, it } from 'vitest';

import { ToolErrorException, type ToolError } from '@misterpdf/core';

import { encryptedPdf, notAPdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { recordingContext } from '../testing/harness.js';
import {
  checkTextLayer,
  extractText,
  hasTextLayer,
  type DocumentText,
  type TextDocumentOpener,
  type TextRequest,
} from './extract.js';
import { ARTICLE_PAGE, article, imageOnlyPdf, pagesOfLines, rotatedPage } from './fixtures.js';

async function read(bytes: Uint8Array, request: Partial<TextRequest> = {}): Promise<DocumentText> {
  const { ctx } = recordingContext();
  return extractText({ bytes, pages: 'all', styles: 'size', ...request }, ctx);
}

async function refusal(
  bytes: Uint8Array,
  request: Partial<TextRequest> = {},
  open?: TextDocumentOpener,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext(signal);
  const thrown: unknown = await extractText({ bytes, pages: 'all', styles: 'size', ...request }, ctx, open).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

describe('what a run carries', () => {
  it('reads the text in the order the document draws it', async () => {
    const text = await read(await article());
    const words = text.pages[0]?.runs.map((run) => run.text).join(' ') ?? '';
    expect(words.indexOf('Quarterly report')).toBeLessThan(words.indexOf('Summary'));
    expect(words.indexOf('Summary')).toBeLessThan(words.indexOf('Risks'));
    expect(words).toContain('Currency exposure');
  });

  it('places each run where it was drawn, as fractions from the bottom left', async () => {
    const text = await read(await article());
    const title = text.pages[0]?.runs.find((run) => run.text === 'Quarterly report');
    expect(title).toBeDefined();
    // Drawn at x 40, baseline 540 on a 400 by 600 page.
    expect(title?.box.leftFraction).toBeCloseTo(40 / ARTICLE_PAGE.width, 3);
    const baseline = 540 / ARTICLE_PAGE.height;
    expect(title?.box.bottomFraction).toBeLessThan(baseline);
    expect((title?.box.bottomFraction ?? 0) + (title?.box.heightFraction ?? 0)).toBeGreaterThan(baseline);
    expect(title?.fontSizePt).toBeCloseTo(24, 5);
  });

  it('reports the page as shown, with its rotation applied', async () => {
    const text = await read(await rotatedPage());
    const page = text.pages[0];
    // A 400 by 300 page turned a quarter is shown 300 wide and 400 tall.
    expect(page?.widthPt).toBeCloseTo(300, 5);
    expect(page?.heightPt).toBeCloseTo(400, 5);
    const run = page?.runs.find((entry) => entry.text === 'turned a quarter');
    // Horizontal in user space is vertical once shown: taller than it is wide.
    expect(run?.box.heightFraction ?? 0).toBeGreaterThan(run?.box.widthFraction ?? 1);
    for (const value of [run?.box.leftFraction, run?.box.bottomFraction]) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('says weight and slant are unknown when they were not asked for', async () => {
    const text = await read(await article());
    for (const run of text.pages[0]?.runs ?? []) {
      expect(run.weight).toBe('unknown');
      expect(run.slant).toBe('unknown');
    }
  });

  it('reads weight and slant from the fonts when asked', async () => {
    const text = await read(await article(), { styles: 'size-and-weight' });
    const runs = text.pages[0]?.runs ?? [];
    expect(runs.find((run) => run.text === 'Quarterly report')?.weight).toBe('bold');
    expect(runs.find((run) => run.text.startsWith('the quarter'))?.weight).toBe('regular');
    expect(runs.find((run) => run.text === 'Noted in passing.')?.slant).toBe('italic');
    expect(runs.find((run) => run.text.startsWith('the quarter'))?.slant).toBe('upright');
  });

  it('marks a fixed-pitch face', async () => {
    const text = await read(await article());
    const runs = text.pages[0]?.runs ?? [];
    expect(runs.find((run) => run.text === 'total = sum(costs)')?.monospace).toBe(true);
    expect(runs.find((run) => run.text === 'Summary')?.monospace).toBe(false);
  });
});

describe('pages', () => {
  it('reads only the pages asked for, and says how many there are', async () => {
    const bytes = await pagesOfLines([['page one'], ['page two'], ['page three']]);
    const text = await read(bytes, { pages: [2, 0] });
    expect(text.pageCount).toBe(3);
    expect(text.pages.map((page) => page.pageIndex)).toEqual([2, 0]);
    expect(text.pages[0]?.runs.some((run) => run.text === 'page three')).toBe(true);
  });

  it('refuses a page the document has not got, and an empty selection', async () => {
    const bytes = await pagesOfLines([['only page']]);
    expect((await refusal(bytes, { pages: [1] }))?.kind).toBe('InvalidInput');
    expect((await refusal(bytes, { pages: [] }))?.kind).toBe('InvalidInput');
    expect((await refusal(bytes, { pages: [0.5] }))?.kind).toBe('InvalidInput');
  });

  it('reports progress per page, determinately', async () => {
    const { ctx, progress } = recordingContext();
    await extractText({ bytes: await pagesOfLines([['a'], ['b'], ['c']]), pages: 'all', styles: 'size' }, ctx);
    const determinate = progress.filter((report) => report.determinacy === 'determinate');
    expect(determinate.map((report) => ('completed' in report ? report.completed : 0))).toEqual([1, 2, 3]);
  });
});

describe('the text layer', () => {
  it('finds one in a document with text', async () => {
    const text = await read(await article());
    expect(hasTextLayer(text)).toBe(true);
    expect(checkTextLayer(text)).toBeUndefined();
  });

  it('finds none in a scan, and says so as a feature of the document rather than its format', async () => {
    const text = await read(await imageOnlyPdf(2));
    expect(text.pages).toHaveLength(2);
    expect(hasTextLayer(text)).toBe(false);
    const error = checkTextLayer(text);
    expect(error?.kind).toBe('UnsupportedFormat');
    expect(error?.kind === 'UnsupportedFormat' ? error.detail.feature : undefined).toBe('no-text-layer');
  });
});

describe('what it refuses', () => {
  it('refuses a damaged document as damaged', async () => {
    expect((await refusal(notAPdf()))?.kind).toBe('CorruptDocument');
    expect((await refusal(await truncatedPdf(0.3)))?.kind).toBeDefined();
  });

  it('refuses an encrypted document as needing a password', async () => {
    expect((await refusal(await encryptedPdf()))?.kind).toBe('PasswordRequired');
  });

  it('reports running out of memory as that, not as a crash', async () => {
    const open: TextDocumentOpener = () => Promise.reject(new RangeError('allocation failed'));
    expect((await refusal(new Uint8Array(1), {}, open))?.kind).toBe('OutOfMemory');
  });

  it('stops between pages when cancelled, and releases the document', async () => {
    const controller = new AbortController();
    let destroyed = false;
    let pagesRead = 0;
    const open: TextDocumentOpener = () =>
      Promise.resolve({
        numPages: 5,
        getPage: () => {
          pagesRead += 1;
          if (pagesRead === 2) controller.abort();
          return Promise.resolve({
            view: { width: 100, height: 100, transform: [1, 0, 0, -1, 0, 100] },
            content: () => Promise.resolve({ items: [], styles: {} }),
            fontFlags: () => Promise.resolve(new Map()),
            cleanup: () => undefined,
          });
        },
        destroy: () => {
          destroyed = true;
          return Promise.resolve();
        },
      });
    const { ctx } = recordingContext(controller.signal);
    const outcome: unknown = await extractText({ bytes: new Uint8Array(1), pages: 'all', styles: 'size' }, ctx, open).then(
      () => 'finished',
      (error: unknown) => error,
    );
    expect(outcome).not.toBe('finished');
    expect(pagesRead).toBe(2);
    expect(destroyed).toBe(true);
  });
});
