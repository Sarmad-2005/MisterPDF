/**
 * PDF to JPG — FR-112.
 *
 * ## Why most of these run against a stubbed renderer
 *
 * There is no canvas in Node, so `drawPageToImage` cannot run here at all — which is the whole
 * reason `rasterisePages` takes its renderer as a seam. What is under test on this page is the
 * *tool*: the guards, the naming, the page count that reaches the names, and the two budget
 * refusals. The rendering itself is `../raster/render.test.ts`'s subject, and the drawing is
 * the one file in the package nothing covers, which is why it was kept branch-light.
 *
 * The three failure cases that matter most — a malformed file, an encrypted one, and an
 * out-of-range selection — run against the *real* opener, because those failures all happen
 * while pdf.js parses and a stub would be asserting that the stub refuses.
 *
 * > FR-112, HW-02, REL-03, UI-04, INV-1, INV-6
 */

import { describe, expect, it } from 'vitest';

import { ToolErrorException, type ToolError, type ToolOutput } from '@misterpdf/core';

import { encryptedPdf, notAPdf, numberedPdf, onePagePdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { DEFAULT_DPI, HIGHEST_DPI } from '../raster/dpi.js';
import { type RasterEngine } from '../raster/render.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { pdfToJpg, runPdfToJpg, type PdfToJpgOptions } from './pdf-to-jpg.js';

/** A4 in points, the size the stubbed pages report. */
const A4 = Object.freeze({ widthPt: 595.28, heightPt: 841.89 }); // config-exempt: ISO 216

/** Room for anything these tests ask for, unless a test is about the ceiling. */
const ROOMY = 400 * 1_000_000; // config-exempt: a test ceiling, not a product limit

const BASE: PdfToJpgOptions = Object.freeze({
  pages: 'all',
  dpi: DEFAULT_DPI,
  maxOutputBytes: ROOMY,
  maxDocuments: 500,
});

/** A renderer that draws nothing and reports a fixed size per page. */
function stubEngine(pageCount: number, bytesPerPage = 1_000): RasterEngine {
  return {
    open: () =>
      Promise.resolve({
        numPages: pageCount,
        getPage: () =>
          Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({
              width: A4.widthPt * scale,
              height: A4.heightPt * scale,
            }),
            render: () => ({ promise: Promise.resolve() }),
            cleanup: () => undefined,
          }),
        destroy: () => Promise.resolve(),
      }),
    draw: () => Promise.resolve(new Uint8Array(bytesPerPage)),
  };
}

async function run(
  options: Partial<PdfToJpgOptions>,
  engine: RasterEngine,
  bytes?: Uint8Array,
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  const source = bytes ?? (await onePagePdf());
  return runPdfToJpg(inputOf([document_(source, 'report.pdf')]), { ...BASE, ...options }, ctx, engine);
}

/** Run and return the kind it refused with, or `undefined` if it did not refuse. */
async function refusal(
  options: Partial<PdfToJpgOptions>,
  engine: RasterEngine = {},
  bytes?: Uint8Array,
  name = 'report.pdf',
  format: 'pdf' | 'txt' = 'pdf',
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext();
  const source = bytes ?? (await onePagePdf());
  const thrown: unknown = await runPdfToJpg(
    inputOf([document_(source, name, format)]),
    { ...BASE, ...options },
    ctx,
    engine,
  ).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

describe('pdfToJpg', () => {
  it('is the tool the registry names', () => {
    expect(pdfToJpg.id).toBe('pdf-to-jpg');
  });

  describe('the happy path', () => {
    it('returns one JPEG per page', async () => {
      const output = await run({}, stubEngine(3));
      expect(output.documents).toHaveLength(3);
      expect(output.documents.map((document) => document.format)).toEqual(['jpg', 'jpg', 'jpg']);
    });

    it('names each image after the page it came from', async () => {
      const output = await run({}, stubEngine(3));
      expect(output.documents.map((document) => document.suggestedName)).toEqual([
        'report-1.jpg',
        'report-2.jpg',
        'report-3.jpg',
      ]);
    });

    it('pads the ordinal to the width of the document, not of the selection', async () => {
      // Pages 9 and 10 of a twelve-page document. A user who asked for two pages still wants
      // them to sort beside the other ten in a folder.
      const output = await run({ pages: [8, 9] }, stubEngine(12));
      expect(output.documents.map((document) => document.suggestedName)).toEqual([
        'report-09.jpg',
        'report-10.jpg',
      ]);
    });

    it('carries the page bytes through untouched', async () => {
      const output = await run({}, stubEngine(2, 512));
      expect(output.documents.map((document) => document.bytes.length)).toEqual([512, 512]);
    });

    it('renders only the selected pages', async () => {
      const output = await run({ pages: [0, 4] }, stubEngine(10));
      expect(output.documents.map((document) => document.suggestedName)).toEqual([
        'report-01.jpg',
        'report-05.jpg',
      ]);
    });

    it('reports progress against the number of pages it will render', async () => {
      const { ctx, progress } = recordingContext();
      await runPdfToJpg(
        inputOf([document_(await onePagePdf(), 'report.pdf')]),
        { ...BASE, pages: [0, 1, 2] },
        ctx,
        stubEngine(5),
      );
      const determinate = progress.filter((report) => report.determinacy === 'determinate');
      expect(determinate.map((report) => ('total' in report ? report.total : undefined))).toEqual([
        3, 3, 3, 3,
      ]);
    });
  });

  describe('what it refuses', () => {
    it('refuses a file that is not a PDF', async () => {
      const error = await refusal({}, stubEngine(1), notAPdf(), 'notes.txt', 'txt');
      expect(error?.kind).toBe('UnsupportedFormat');
    });

    it('refuses a malformed PDF, through the real engine', async () => {
      const error = await refusal({}, {}, notAPdf());
      expect(error?.kind).toBe('CorruptDocument');
    });

    it('refuses a truncated PDF, through the real engine', async () => {
      const error = await refusal({}, {}, await truncatedPdf());
      expect(error?.kind).toBe('CorruptDocument');
    });

    it('asks for the password of an encrypted PDF, through the real engine', async () => {
      const error = await refusal({}, {}, await encryptedPdf());
      expect(error?.kind).toBe('PasswordRequired');
    });

    it('refuses a page that the document does not have', async () => {
      const error = await refusal({ pages: [99] }, {}, await numberedPdf(3));
      expect(error?.kind).toBe('InvalidInput');
    });

    it('refuses a resolution outside the offered bounds', async () => {
      const error = await refusal({ dpi: 4_000 }, stubEngine(1));
      expect(error?.kind).toBe('InvalidInput');
    });

    it('checks the resolution before it parses anything', async () => {
      // The file is rubbish and the DPI is impossible. The DPI is the user's own typing and
      // is the answer they can act on, so it has to be the one they get.
      const error = await refusal({ dpi: 4_000 }, {}, notAPdf());
      expect(error?.kind).toBe('InvalidInput');
    });

    it('refuses two documents', async () => {
      const { ctx } = recordingContext();
      const one = document_(await onePagePdf(), 'a.pdf');
      const thrown: unknown = await runPdfToJpg(inputOf([one, one]), BASE, ctx, stubEngine(1)).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe(
        'InvalidInput',
      );
    });
  });

  describe('the memory ceiling (HW-02)', () => {
    it('refuses before drawing when the projection exceeds the ceiling', async () => {
      let drawn = 0;
      const engine: RasterEngine = {
        ...stubEngine(200),
        draw: () => {
          drawn += 1;
          return Promise.resolve(new Uint8Array(1_000));
        },
      };
      const error = await refusal({ dpi: HIGHEST_DPI, maxOutputBytes: 1_000_000 }, engine);
      expect(error?.kind).toBe('OutOfMemory');
      expect(error?.kind === 'OutOfMemory' ? error.detail.stage : undefined).toBe('assemble');
      // The point of projecting: nothing was rendered at all.
      expect(drawn).toBe(0);
    });

    it('refuses mid-run when the real output outgrows the projection', async () => {
      // Pages that encode far larger than the median the projection assumed — a document of
      // photographs. The projection passes and the measurement is what stops it.
      const error = await refusal(
        { maxOutputBytes: 5_000_000 },
        stubEngine(20, 2_000_000),
      );
      expect(error?.kind).toBe('OutOfMemory');
    });

    it('reports an allocation failure as OutOfMemory rather than as a crash', async () => {
      const engine: RasterEngine = {
        ...stubEngine(3),
        draw: () => Promise.reject(new RangeError('alloc')),
      };
      const error = await refusal({}, engine);
      expect(error?.kind).toBe('OutOfMemory');
    });

    /**
     * The acceptance test the batch was given: 200 pages at the highest offered DPI either
     * completes or fails cleanly, and never crashes the tab.
     *
     * Both outcomes are accepted deliberately. Which one happens is a function of the
     * configured ceiling, and pinning it to one would make this test an assertion about
     * `.env` rather than about the tool. What it does pin is that the answer is one of the
     * two: a `RangeError` escaping as an unclassified crash fails here, and so does a run
     * that quietly returns fewer images than it was asked for.
     */
    it('either completes or refuses cleanly at 200 pages and 300 dpi', async () => {
      const { ctx } = recordingContext();
      const outcome: ToolOutput | ToolError | undefined = await runPdfToJpg(
        inputOf([document_(await onePagePdf(), 'report.pdf')]),
        { pages: 'all', dpi: HIGHEST_DPI, maxOutputBytes: ROOMY, maxDocuments: 500 },
        ctx,
        stubEngine(200, 1_400_000),
      ).then(
        (output: ToolOutput) => output,
        (error: unknown) => (error instanceof ToolErrorException ? error.error : undefined),
      );

      expect(outcome).toBeDefined();
      if (outcome !== undefined && 'documents' in outcome) {
        expect(outcome.documents).toHaveLength(200);
        expect(outcome.documents.at(-1)?.suggestedName).toBe('report-200.jpg');
      } else {
        expect(outcome?.kind).toBe('OutOfMemory');
      }
    });

    it('releases every page it renders, however the run ends', async () => {
      const cleaned: number[] = [];
      const engine: RasterEngine = {
        open: () =>
          Promise.resolve({
            numPages: 4,
            getPage: (oneBased: number) =>
              Promise.resolve({
                getViewport: ({ scale }: { scale: number }) => ({
                  width: A4.widthPt * scale,
                  height: A4.heightPt * scale,
                }),
                render: () => ({ promise: Promise.resolve() }),
                cleanup: () => {
                  cleaned.push(oneBased - 1);
                },
              }),
            destroy: () => Promise.resolve(),
          }),
        draw: () => Promise.resolve(new Uint8Array(1_000)),
      };
      await run({}, engine);
      // Twice each, and that is the arrangement rather than a leak: every selected page is
      // opened once to be measured, before any is drawn, so that an impossible job is refused
      // before the wait instead of during it. Both passes release what they opened.
      expect(cleaned).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    });
  });

  describe('cancellation', () => {
    it('stops without producing a refusal', async () => {
      const controller = new AbortController();
      controller.abort();
      const { ctx } = recordingContext(controller.signal);
      const thrown: unknown = await runPdfToJpg(
        inputOf([document_(await onePagePdf(), 'report.pdf')]),
        BASE,
        ctx,
        stubEngine(3),
      ).then(
        () => undefined,
        (error: unknown) => error,
      );
      // Cancellation is not a failure and the taxonomy has no kind for it.
      expect(thrown instanceof ToolErrorException).toBe(false);
    });
  });
});

describeToolInvariants({
  directory: 'pdf-to-jpg',
  shared: ['raster'],
  run: async () => {
    const { ctx } = recordingContext();
    return runPdfToJpg(
      inputOf([document_(await onePagePdf(), 'report.pdf')]),
      BASE,
      ctx,
      stubEngine(2),
    );
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return runPdfToJpg(
      inputOf([document_(notAPdf(), 'notes.txt', 'txt')]),
      BASE,
      ctx,
      stubEngine(1),
    );
  },
});
