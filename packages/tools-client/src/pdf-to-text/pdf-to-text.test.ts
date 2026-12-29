/**
 * PDF to text — FR-123.
 *
 * Every case against the real pdf.js: the failures this tool can meet all happen while the
 * document is parsed, and a stub would be asserting that the stub refuses.
 */

import { describe, expect, it } from 'vitest';

import type { ToolOutput } from '@misterpdf/core';

import { encryptedPdf, notAPdf, onePixelJpg, truncatedPdf } from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import type { TextDocumentOpener } from '../text/extract.js';
import { BODY, article, imageOnlyPdf, pagesOfLines } from '../text/fixtures.js';
import { pdfToText, runPdfToText } from './pdf-to-text.js';

async function run(bytes: Uint8Array, name = 'report.pdf'): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return pdfToText.run(inputOf([document_(bytes, name)]), {}, ctx);
}

async function textOf(bytes: Uint8Array): Promise<string> {
  const output = await run(bytes);
  return new TextDecoder().decode(output.documents[0]?.bytes);
}

describe('happy path', () => {
  it('returns one plain-text file named after the document', async () => {
    const output = await run(await article(), 'quarterly report.pdf');
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.format).toBe('txt');
    expect(output.documents[0]?.suggestedName).toBe('quarterly report.txt');
  });

  it('keeps the document’s lines, and marks paragraphs with a blank line', async () => {
    const text = await textOf(await article());
    expect(text.startsWith('Quarterly report\n\nSummary\n\n')).toBe(true);
    expect(text).toContain(`${BODY.first.join('\n')}\n\n${BODY.second.join('\n')}`);
    expect(text).toContain('\u2022 Supplier delay on the new line\n\u2022 Currency exposure');
    expect(text.endsWith('total = sum(costs)\n')).toBe(true);
  });

  it('separates pages with a blank line and nothing else', async () => {
    const text = await textOf(await pagesOfLines([['first page'], ['second page']]));
    expect(text).toBe('first page\n\nsecond page\n');
    expect(text).not.toContain('\f');
  });

  it('writes UTF-8 with no byte-order mark', async () => {
    const output = await run(await article());
    const bytes = output.documents[0]?.bytes ?? new Uint8Array();
    expect([...bytes.slice(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
    // The bullet survives as its three UTF-8 bytes.
    expect(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).toContain('\u2022');
  });

  it('skips a blank page without leaving a gap', async () => {
    const text = await textOf(await pagesOfLines([['before'], [], ['after']]));
    expect(text).toBe('before\n\nafter\n');
  });

  it('reports progress through every page, then the assembly', async () => {
    const { ctx, progress } = recordingContext();
    await pdfToText.run(inputOf([document_(await pagesOfLines([['a'], ['b']]))]), {}, ctx);
    expect(progress.at(-1)).toEqual({ determinacy: 'indeterminate', stage: 'assemble' });
    expect(progress.some((report) => report.determinacy === 'determinate' && report.completed === 2)).toBe(true);
  });
});

describe('what it refuses', () => {
  it('refuses a malformed PDF as damaged', async () => {
    expect((await refusalOf(pdfToText, inputOf([document_(notAPdf())]), {}))?.kind).toBe('CorruptDocument');
    const truncated = await refusalOf(pdfToText, inputOf([document_(await truncatedPdf(0.3))]), {});
    expect(truncated?.kind).toBeDefined();
    expect(truncated?.kind).not.toBe('Internal');
  });

  it('refuses an encrypted PDF as needing a password', async () => {
    expect((await refusalOf(pdfToText, inputOf([document_(await encryptedPdf())]), {}))?.kind).toBe(
      'PasswordRequired',
    );
  });

  it('refuses a scan with no text layer, saying so, instead of returning an empty file', async () => {
    const error = await refusalOf(pdfToText, inputOf([document_(await imageOnlyPdf(3))]), {});
    expect(error?.kind).toBe('UnsupportedFormat');
    expect(error?.kind === 'UnsupportedFormat' ? error.detail.feature : undefined).toBe('no-text-layer');
  });

  it('refuses anything but exactly one PDF', async () => {
    const pdf = await article();
    expect((await refusalOf(pdfToText, inputOf([]), {}))?.kind).toBe('InvalidInput');
    expect((await refusalOf(pdfToText, inputOf([document_(pdf), document_(pdf)]), {}))?.kind).toBe('InvalidInput');
    expect((await refusalOf(pdfToText, inputOf([document_(onePixelJpg(), 'a.jpg', 'jpg')]), {}))?.kind).toBe(
      'UnsupportedFormat',
    );
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const open: TextDocumentOpener = () => {
      controller.abort();
      return Promise.reject(new Error('opening was interrupted'));
    };
    const { ctx } = recordingContext(controller.signal);
    const outcome: unknown = await runPdfToText(inputOf([document_(await article())]), ctx, open).then(
      () => 'finished',
      (error: unknown) => error,
    );
    expect(outcome).not.toBe('finished');
    expect(controller.signal.aborted).toBe(true);
  });
});

describeToolInvariants({
  directory: 'pdf-to-text',
  shared: ['text', 'raster'],
  run: async () => run(await article()),
  refuse: async () => run(notAPdf()),
});
