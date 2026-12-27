/**
 * Split PDF — FR-102.
 *
 * The success path is the easy half. What these cover is the other one: every way a range
 * can be wrong, a document with nothing to cut at, cancellation part-way through, and the
 * two invariants a client tool has to prove rather than assert — that it imports nothing it
 * should not (INV-1) and that nothing about the user's file leaves the device (INV-6).
 *
 * They run the real library over real documents, for the reason merge's tests give: the
 * error classifier discriminates pdf-lib's failures by message text, because its exported
 * error classes do not survive `instanceof` in its published build, and message text is
 * exactly the kind of thing a version bump reworks. A mock would agree with the classifier
 * forever and prove nothing.
 *
 * The outline tests go further than that. pdf-lib has no outline API at all, so
 * `readBookmarks` reads the object graph directly, and the only evidence it reads it the way
 * real producers write it is a fixture that writes all four destination forms and a test
 * that asserts each one resolves.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  asFileName,
  isToolError,
  serveToolModule,
  ToolErrorException,
  type FormatId,
  type InputDocument,
  type ToolContext,
  type ToolError,
  type ToolInput,
  type ToolProgress,
  type WorkerMessage,
  type WorkerMessageEvent,
  type WorkerSelfPort,
} from '@misterpdf/core';

import { splitPdf } from './split-pdf.js';
import type { SplitPdfOptions } from './options.js';
import {
  emptyBytes,
  encryptedPdf,
  headerOnly,
  notAPdf,
  numberedPdf,
  onePagePdf,
  pageWidthsOf,
  truncatedPdf,
  withCyclicOutline,
  withOutline,
  withUnresolvableOutline,
  type DestinationStyle,
} from './fixtures.js';

// --- Harness -------------------------------------------------------------------------

const document_ = (
  bytes: Uint8Array,
  name = 'input.pdf',
  format: FormatId = 'pdf',
): InputDocument => ({
  name: asFileName(name),
  bytes: asFileContent(bytes),
  format,
});

const inputOf = (documents: readonly InputDocument[]): ToolInput => ({ documents });

/**
 * The output cap, as the tool receives it.
 *
 * A required option with no default (DC-09, INV-4), so every call names one. High enough
 * that the ordinary tests are never refused by it, and the tests that are about the cap
 * pass their own.
 */
const MAX_DOCUMENTS = 500;

const byRanges = (
  ranges: readonly { readonly from: number; readonly to: number }[],
  delivery: SplitPdfOptions['delivery'] = 'files',
  maxDocuments = MAX_DOCUMENTS,
): SplitPdfOptions => ({ mode: 'ranges', ranges, delivery, maxDocuments });

const byInterval = (
  pagesPerFile: number,
  delivery: SplitPdfOptions['delivery'] = 'files',
  maxDocuments = MAX_DOCUMENTS,
): SplitPdfOptions => ({ mode: 'interval', pagesPerFile, delivery, maxDocuments });

const byBookmarks = (
  delivery: SplitPdfOptions['delivery'] = 'files',
  maxDocuments = MAX_DOCUMENTS,
): SplitPdfOptions => ({ mode: 'bookmarks', delivery, maxDocuments });

/** A context that records what the tool reported, which is half of what UI-04 asks for. */
function recordingContext(signal?: AbortSignal): {
  readonly ctx: ToolContext;
  readonly progress: ToolProgress[];
} {
  const progress: ToolProgress[] = [];
  return {
    progress,
    ctx: {
      onProgress: (report) => progress.push(report),
      signal: signal ?? new AbortController().signal,
    },
  };
}

/**
 * Run the tool and return the `ToolError` it refused with, or fail the test.
 *
 * Nothing is rethrown. A bare `throw` inside `packages/tools-client` is a lint error —
 * every failure resolves to a kind from the taxonomy — and the rule covers this file too,
 * which is right: a test that rethrows an unclassified error reports it as a crash rather
 * than as the finding it is.
 */
async function refusalOf(input: ToolInput, options: SplitPdfOptions): Promise<ToolError> {
  const { ctx } = recordingContext();
  const thrown: unknown = await splitPdf.run(input, options, ctx).then(
    () => undefined,
    (error: unknown) => error,
  );
  if (thrown instanceof ToolErrorException) return thrown.error;
  return expect.unreachable(`expected a refusal from the taxonomy, got: ${String(thrown)}`);
}

/** The page widths of every output document, which is what proves which pages went where. */
async function piecesOf(input: ToolInput, options: SplitPdfOptions): Promise<number[][]> {
  const output = await splitPdf.run(input, options, recordingContext().ctx);
  return Promise.all(output.documents.map((entry) => pageWidthsOf(entry.bytes)));
}

// --- By page range (FR-102) -------------------------------------------------------------

describe('splitting by page range', () => {
  it('produces one document per range, with the pages the range names', async () => {
    // Page n has width 99 + n, so an assertion reads as the page numbers a user typed.
    const source = await numberedPdf(10);

    const pieces = await piecesOf(
      inputOf([document_(source)]),
      byRanges([
        { from: 1, to: 3 },
        { from: 7, to: 7 },
        { from: 9, to: 10 },
      ]),
    );

    expect(pieces).toEqual([[100, 101, 102], [106], [108, 109]]);
  });

  it('includes both ends of a range', async () => {
    // `1-3` is three pages. A range tool whose ranges exclude their last page is a tool
    // people stop trusting on the first use.
    const pieces = await piecesOf(
      inputOf([document_(await numberedPdf(5))]),
      byRanges([{ from: 1, to: 3 }]),
    );
    expect(pieces[0]).toHaveLength(3);
  });

  it('leaves out pages no range names', async () => {
    const pieces = await piecesOf(
      inputOf([document_(await numberedPdf(10))]),
      byRanges([{ from: 2, to: 2 }]),
    );
    // Not "everything else in a second file": a page nobody asked for goes nowhere.
    expect(pieces).toEqual([[101]]);
  });

  it('keeps the ranges in the order they were given', async () => {
    const pieces = await piecesOf(
      inputOf([document_(await numberedPdf(6))]),
      byRanges([
        { from: 5, to: 6 },
        { from: 1, to: 2 },
      ]),
    );
    // The ranges are the user's own arrangement, the same way the order of the input is for
    // merge. Sorting them would be deciding on their behalf.
    expect(pieces).toEqual([
      [104, 105],
      [100, 101],
    ]);
  });

  it('allows two ranges to overlap', async () => {
    const pieces = await piecesOf(
      inputOf([document_(await numberedPdf(6))]),
      byRanges([
        { from: 1, to: 3 },
        { from: 2, to: 4 },
      ]),
    );
    // Pulling the same appendix into two extracts is a thing people do.
    expect(pieces).toEqual([
      [100, 101, 102],
      [101, 102, 103],
    ]);
  });

  it('covers the whole document when the range does', async () => {
    const pieces = await piecesOf(
      inputOf([document_(await numberedPdf(4))]),
      byRanges([{ from: 1, to: 4 }]),
    );
    expect(pieces).toEqual([[100, 101, 102, 103]]);
  });
});

// --- Every N pages (FR-102) ---------------------------------------------------------------

describe('splitting every few pages', () => {
  it('divides the document into equal pieces', async () => {
    const pieces = await piecesOf(inputOf([document_(await numberedPdf(6))]), byInterval(2));
    expect(pieces).toEqual([
      [100, 101],
      [102, 103],
      [104, 105],
    ]);
  });

  it('puts the remainder in the last piece', async () => {
    const pieces = await piecesOf(inputOf([document_(await numberedPdf(7))]), byInterval(3));
    expect(pieces).toEqual([[100, 101, 102], [103, 104, 105], [106]]);
  });

  it('produces one piece per page at an interval of one', async () => {
    const pieces = await piecesOf(inputOf([document_(await numberedPdf(4))]), byInterval(1));
    expect(pieces).toEqual([[100], [101], [102], [103]]);
  });

  it('produces one piece when the interval is larger than the document', async () => {
    // Not an error, for the same reason merging one file is not: the operation has an
    // unambiguous answer and gives it (UI-10).
    const pieces = await piecesOf(inputOf([document_(await numberedPdf(3))]), byInterval(50));
    expect(pieces).toEqual([[100, 101, 102]]);
  });
});

// --- At bookmarks (FR-102) ----------------------------------------------------------------

describe('splitting at bookmarks', () => {
  /**
   * Every destination form, because every one of them is some producer's output.
   *
   * A direct array is the straightforward case; LaTeX writes named destinations through a
   * name tree; older tools write them through the catalogue's `/Dests` dictionary; Word
   * writes `/A` action dictionaries. A resolver that handled only the first would do nothing
   * at all on a large share of real PDFs, and would pass a test that only built the first.
   */
  it.each<DestinationStyle>(['array', 'named-dests', 'named-tree', 'action'])(
    'resolves a destination written as %s',
    async (style) => {
      const source = await withOutline(
        [100, 101, 102, 103, 104, 105],
        [
          { page: 1, title: 'One' },
          { page: 4, title: 'Two' },
        ],
        style,
      );

      const pieces = await piecesOf(inputOf([document_(source)]), byBookmarks());
      expect(pieces).toEqual([
        [100, 101, 102],
        [103, 104, 105],
      ]);
    },
  );

  it('keeps the pages before the first bookmark rather than dropping them', async () => {
    // A title page or a table of contents in front of chapter one. Dropping pages nobody
    // mentioned is the one outcome a split tool must never produce.
    const source = await withOutline(
      [100, 101, 102, 103],
      [
        { page: 3, title: 'Chapter one' },
        { page: 4, title: 'Chapter two' },
      ],
    );

    const pieces = await piecesOf(inputOf([document_(source)]), byBookmarks());
    expect(pieces).toEqual([[100, 101], [102], [103]]);
  });

  it('treats two bookmarks on one page as a single cut', async () => {
    const source = await withOutline(
      [100, 101, 102, 103],
      [
        { page: 1, title: 'Title' },
        { page: 3, title: 'Chapter' },
        { page: 3, title: 'Chapter, again' },
      ],
    );

    const pieces = await piecesOf(inputOf([document_(source)]), byBookmarks());
    expect(pieces).toEqual([
      [100, 101],
      [102, 103],
    ]);
  });

  it('cuts in page order even when the outline is not in page order', async () => {
    // Unusual and legal: an outline is under no obligation to run forwards.
    const source = await withOutline(
      [100, 101, 102, 103, 104],
      [
        { page: 4, title: 'Later' },
        { page: 2, title: 'Earlier' },
      ],
    );

    const pieces = await piecesOf(inputOf([document_(source)]), byBookmarks());
    expect(pieces).toEqual([[100], [101, 102], [103, 104]]);
  });

  it('names a piece after its bookmark', async () => {
    const source = await withOutline(
      [100, 101, 102, 103],
      [
        { page: 1, title: 'Introduction' },
        { page: 3, title: 'Appendix B' },
      ],
    );

    const output = await splitPdf.run(
      inputOf([document_(source, 'thesis.pdf')]),
      byBookmarks(),
      recordingContext().ctx,
    );

    // The whole point of splitting at bookmarks: recognising the chapter in a downloads
    // folder. An ordinal is always present, so two chapters with the same title still
    // produce two files.
    expect(output.documents.map((entry) => entry.suggestedName)).toEqual([
      'thesis-1-Introduction.pdf',
      'thesis-2-Appendix B.pdf',
    ]);
  });

  it('refuses a document with no outline at all', async () => {
    // Nothing to cut at, and we say so rather than falling back to some other division.
    const error = await refusalOf(
      inputOf([document_(await numberedPdf(5))]),
      byBookmarks(),
    );
    expect(error.kind).toBe('InvalidInput');
    expect(error.detail).toEqual({ expectation: 'page-selection' });
  });

  it('refuses a document whose only bookmark points nowhere', async () => {
    // A heading-only entry is legal, and it is not a cut point. Skipped, leaving none,
    // which is the same refusal as having no outline — the user cannot tell the difference
    // and does not need to.
    const error = await refusalOf(
      inputOf([document_(await withUnresolvableOutline(4))]),
      byBookmarks(),
    );
    expect(error.kind).toBe('InvalidInput');
  });

  it('terminates on an outline that points back at itself', async () => {
    // A walker without a visited set runs until the tab dies, which on a phone is the
    // failure PR-12 exists to prevent. One resolvable entry on page one, reached once.
    const pieces = await piecesOf(
      inputOf([document_(await withCyclicOutline(3))]),
      byBookmarks(),
    );
    expect(pieces).toEqual([[100, 101, 102]]);
  });

  it('splits by range on a document whose outline is malformed', async () => {
    // Reading the outline is defensive throughout: a broken outline must not fail an
    // operation that never needed it.
    const pieces = await piecesOf(
      inputOf([document_(await withUnresolvableOutline(4))]),
      byRanges([{ from: 2, to: 3 }]),
    );
    expect(pieces).toEqual([[101, 102]]);
  });
});

// --- A single-page document ------------------------------------------------------------

describe('a single-page document', () => {
  it('splits into one piece by range', async () => {
    const pieces = await piecesOf(
      inputOf([document_(await onePagePdf(321))]),
      byRanges([{ from: 1, to: 1 }]),
    );
    expect(pieces).toEqual([[321]]);
  });

  it('splits into one piece at any interval', async () => {
    const pieces = await piecesOf(inputOf([document_(await onePagePdf(321))]), byInterval(5));
    expect(pieces).toEqual([[321]]);
  });

  it('refuses a range that reaches past the only page', async () => {
    const error = await refusalOf(
      inputOf([document_(await onePagePdf())]),
      byRanges([{ from: 1, to: 2 }]),
    );
    expect(error.kind).toBe('InvalidInput');
    expect(error.detail).toEqual({ expectation: 'page-range' });
  });

  it('names the one piece after the source document', async () => {
    const output = await splitPdf.run(
      inputOf([document_(await onePagePdf(), 'contract.pdf')]),
      byRanges([{ from: 1, to: 1 }]),
      recordingContext().ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('contract-1-1.pdf');
  });

  it('still produces an archive when asked for one', async () => {
    const output = await splitPdf.run(
      inputOf([document_(await onePagePdf(), 'contract.pdf')]),
      byRanges([{ from: 1, to: 1 }], 'archive'),
      recordingContext().ctx,
    );
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.format).toBe('zip');
  });
});

// --- Invalid ranges ----------------------------------------------------------------------

describe('invalid ranges', () => {
  it.each([
    ['no ranges at all', []],
    ['a range that runs backwards', [{ from: 4, to: 2 }]],
    ['a range starting at zero', [{ from: 0, to: 2 }]],
    ['a negative range', [{ from: -3, to: -1 }]],
    ['a range past the end', [{ from: 8, to: 12 }]],
    ['a range starting past the end', [{ from: 11, to: 11 }]],
    ['a fractional bound', [{ from: 1, to: 2.5 }]],
    ['a bound that is not a number', [{ from: 1, to: Number.NaN }]],
    ['an infinite bound', [{ from: 1, to: Number.POSITIVE_INFINITY }]],
    // One bad range among good ones. The whole request is refused rather than producing
    // most of it: a user who gets two files out of three has to work out which is missing.
    ['one bad range among good ones', [{ from: 1, to: 2 }, { from: 9, to: 20 }, { from: 3, to: 4 }]],
  ])('refuses %s', async (_label, ranges) => {
    const error = await refusalOf(
      inputOf([document_(await numberedPdf(10))]),
      byRanges(ranges),
    );
    expect(error.kind).toBe('InvalidInput');
    expect(error.detail).toEqual({ expectation: 'page-range' });
  });

  it('refuses before copying anything, so a bad range costs nothing', async () => {
    const { ctx, progress } = recordingContext();
    await expect(
      splitPdf.run(
        inputOf([document_(await numberedPdf(10))]),
        byRanges([{ from: 1, to: 50 }]),
        ctx,
      ),
    ).rejects.toThrow();

    // The indeterminate `load` report is allowed — the document was read to find out how
    // many pages it has. Nothing was copied.
    expect(progress.filter((report) => report.determinacy === 'determinate')).toHaveLength(0);
  });

  it.each([
    ['an interval of zero', 0],
    ['a negative interval', -2],
    ['a fractional interval', 1.5],
    ['an interval that is not a number', Number.NaN],
  ])('refuses %s', async (_label, pagesPerFile) => {
    const error = await refusalOf(
      inputOf([document_(await numberedPdf(6))]),
      byInterval(pagesPerFile),
    );
    expect(error.kind).toBe('InvalidInput');
    // Attributed to the number, which is what the user controls in this mode.
    expect(error.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses a request for more documents than the device may produce', async () => {
    // HW-02: every piece is built and held before any is handed back, so the count is what
    // decides whether a phone survives. Refused at the plan, not after a minute of copying.
    const error = await refusalOf(
      inputOf([document_(await numberedPdf(10))]),
      byInterval(1, 'files', 4),
    );
    expect(error.kind).toBe('InvalidInput');
    expect(error.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses a cap that is not a usable number', async () => {
    const error = await refusalOf(
      inputOf([document_(await numberedPdf(4))]),
      byInterval(2, 'files', 0),
    );
    expect(error.kind).toBe('InvalidInput');
  });

  it('accepts a request that exactly meets the cap', async () => {
    // The boundary in the other direction, so the comparison cannot be off by one.
    const pieces = await piecesOf(
      inputOf([document_(await numberedPdf(4))]),
      byInterval(1, 'files', 4),
    );
    expect(pieces).toHaveLength(4);
  });
});

// --- Delivery (UI-05) ----------------------------------------------------------------------

describe('delivery', () => {
  it('returns one document per piece as separate files', async () => {
    const output = await splitPdf.run(
      inputOf([document_(await numberedPdf(6), 'report.pdf')]),
      byInterval(2),
      recordingContext().ctx,
    );

    expect(output.documents).toHaveLength(3);
    for (const entry of output.documents) {
      expect(entry.format).toBe('pdf');
    }
    // Ordinals are padded so a folder sorts back into page order.
    expect(output.documents.map((entry) => entry.suggestedName)).toEqual([
      'report-1-1-2.pdf',
      'report-2-3-4.pdf',
      'report-3-5-6.pdf',
    ]);
  });

  it('pads ordinals so ten sorts after nine', async () => {
    const output = await splitPdf.run(
      inputOf([document_(await numberedPdf(12), 'report.pdf')]),
      byInterval(1),
      recordingContext().ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('report-01-1.pdf');
    expect(output.documents[11]?.suggestedName).toBe('report-12-12.pdf');
  });

  it('returns exactly one document as an archive', async () => {
    const output = await splitPdf.run(
      inputOf([document_(await numberedPdf(6), 'report.pdf')]),
      byInterval(2, 'archive'),
      recordingContext().ctx,
    );

    // The option changed the output count, which is the thing split has that merge has not.
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.format).toBe('zip');
    expect(output.documents[0]?.suggestedName).toBe('report.zip');
  });

  it('writes a real ZIP, with one entry per piece, in page order', async () => {
    const output = await splitPdf.run(
      inputOf([document_(await numberedPdf(6), 'report.pdf')]),
      byInterval(2, 'archive'),
      recordingContext().ctx,
    );

    const bytes = output.documents[0]?.bytes ?? new Uint8Array();
    // The local file header signature. An archive only this tool can read is not an archive.
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const { unzipSync } = await import('fflate');
    const entries = unzipSync(bytes);
    const names = Object.keys(entries).sort();
    // The names the tool suggested, unchanged — D-10. The archive adds no ordinal of its
    // own, because `pieceName` already carries one and `delivery: 'files'` needs it there:
    // a piece that only sorts correctly inside a ZIP does not sort at all on the path that
    // has no ZIP. Packing these used to produce `1-report-1-1-2.pdf`.
    expect(names).toEqual(['report-1-1-2.pdf', 'report-2-3-4.pdf', 'report-3-5-6.pdf']);

    // And the pieces inside are the pieces, not three copies of something.
    const first = entries[names[0] ?? ''];
    expect(await pageWidthsOf(first ?? new Uint8Array())).toEqual([100, 101]);
  });

  it.each([
    ['REPORT.PDF', 'REPORT-1-1-2.pdf'],
    ['Report.Pdf', 'Report-1-1-2.pdf'],
    ['notes', 'notes-1-1-2.pdf'],
    ['  spaced  ', 'spaced-1-1-2.pdf'],
    ['', 'document-1-1-2.pdf'],
    ['.pdf', 'document-1-1-2.pdf'],
  ])('derives a usable name from %j', async (name, expected) => {
    const output = await splitPdf.run(
      inputOf([document_(await numberedPdf(4), name)]),
      byInterval(2),
      recordingContext().ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe(expected);
  });

  it.each([
    // A bookmark title goes into a suggested name, so anything a filesystem or a browser
    // would rewrite comes out first.
    ['../../etc/passwd', 'etcpasswd'],
    ['Chapter: one?', 'Chapter one'],
    ['  padded  ', 'padded'],
    ['...hidden', 'hidden'],
  ])('sanitises a bookmark title of %j before putting it in a name', async (title, expected) => {
    const source = await withOutline([100, 101], [{ page: 1, title }]);
    const output = await splitPdf.run(
      inputOf([document_(source, 'doc.pdf')]),
      byBookmarks(),
      recordingContext().ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe(`doc-1-${expected}.pdf`);
  });

  it('keeps a non-Latin bookmark title', async () => {
    // UI-11 makes Urdu a first-class language; a sanitiser that kept only ASCII would
    // reduce an Urdu chapter title to nothing.
    const title = 'باب اول';
    const source = await withOutline([100, 101], [{ page: 1, title }]);
    const output = await splitPdf.run(
      inputOf([document_(source, 'doc.pdf')]),
      byBookmarks(),
      recordingContext().ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe(`doc-1-${title}.pdf`);
  });

  it('falls back to the page range when a title sanitises to nothing', async () => {
    const source = await withOutline([100, 101], [{ page: 1, title: '///' }]);
    const output = await splitPdf.run(
      inputOf([document_(source, 'doc.pdf')]),
      byBookmarks(),
      recordingContext().ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('doc-1-1-2.pdf');
  });

  it('produces documents a reader can open', async () => {
    const output = await splitPdf.run(
      inputOf([document_(await numberedPdf(5))]),
      byInterval(2),
      recordingContext().ctx,
    );

    for (const entry of output.documents) {
      expect(new TextDecoder().decode(entry.bytes.slice(0, 5))).toBe('%PDF-');
      await expect(
        PDFDocument.load(entry.bytes, { throwOnInvalidObject: true }),
      ).resolves.toBeDefined();
    }
  });
});

// --- Progress (UI-04) ------------------------------------------------------------------

describe('progress', () => {
  it('starts indeterminate, because the total is not known until the file is parsed', async () => {
    // This is the shape that differs from merge. Merge's first report is `0 of 10`: it
    // knows the total before it reads a byte. Split cannot, in any mode.
    const { ctx, progress } = recordingContext();
    await splitPdf.run(inputOf([document_(await numberedPdf(6))]), byInterval(2), ctx);

    expect(progress[0]).toEqual({ determinacy: 'indeterminate', stage: 'load' });
  });

  it('becomes determinate once the plan is known, and counts pieces', async () => {
    const { ctx, progress } = recordingContext();
    await splitPdf.run(inputOf([document_(await numberedPdf(6))]), byInterval(2), ctx);

    const determinate = progress.filter((report) => report.determinacy === 'determinate');
    expect(
      determinate.map((report) => (report.determinacy === 'determinate' ? report.completed : -1)),
    ).toEqual([1, 2, 3]);
    for (const report of determinate) {
      // A determinate report of nothing is indeterminate; the contract says total is never
      // zero, and a progress bar divides by it.
      expect(report.determinacy === 'determinate' && report.total).toBe(3);
    }
  });

  it('ends indeterminate while packing an archive, and not otherwise', async () => {
    const separate = recordingContext();
    await splitPdf.run(inputOf([document_(await numberedPdf(4))]), byInterval(2), separate.ctx);
    // Nothing indivisible happens after the last piece, so the run does not claim otherwise.
    expect(separate.progress.at(-1)?.determinacy).toBe('determinate');

    const archived = recordingContext();
    await splitPdf.run(
      inputOf([document_(await numberedPdf(4))]),
      byInterval(2, 'archive'),
      archived.ctx,
    );
    expect(archived.progress.at(-1)).toEqual({ determinacy: 'indeterminate', stage: 'assemble' });
  });

  it('never reports more completed than total', async () => {
    const { ctx, progress } = recordingContext();
    await splitPdf.run(inputOf([document_(await numberedPdf(7))]), byInterval(2), ctx);

    for (const report of progress) {
      if (report.determinacy !== 'determinate') continue;
      expect(report.completed).toBeLessThanOrEqual(report.total);
      expect(report.completed).toBeGreaterThanOrEqual(0);
    }
  });

  it('names a stage the user can be told about', async () => {
    // REL-03: when a run fails for want of memory the user is told which part of the
    // operation ran out, and the stage comes from the last progress report.
    const { ctx, progress } = recordingContext();
    await splitPdf.run(
      inputOf([document_(await numberedPdf(4))]),
      byInterval(2, 'archive'),
      ctx,
    );

    for (const report of progress) {
      expect(['load', 'process', 'assemble']).toContain(report.stage);
    }
  });
});

// --- Refusals ----------------------------------------------------------------------------

describe('refusals', () => {
  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      inputOf([document_(notAPdf(), 'letter.docx', 'docx')]),
      byInterval(2),
    );
    expect(error.kind).toBe('UnsupportedFormat');
    expect(error.detail).toEqual({ detected: 'docx', accepted: ['pdf'] });
  });

  it('refuses an empty selection', async () => {
    const error = await refusalOf(inputOf([]), byInterval(2));
    expect(error.kind).toBe('InvalidInput');
    expect(error.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses two documents', async () => {
    // There is no reading of "split these two documents" into one operation: the page
    // numbers the user typed would refer to two different documents. Note the contrast with
    // merge, which accepts any number and treats one as a copy of itself.
    const error = await refusalOf(
      inputOf([document_(await numberedPdf(4)), document_(await numberedPdf(4))]),
      byInterval(2),
    );
    expect(error.kind).toBe('InvalidInput');
    expect(error.detail).toEqual({ expectation: 'file-selection' });
  });

  // FR-117, LEG-04: the document is protected and we do not get in. The kind carries no
  // attempt count because the system must not look as though trying again might work.
  it('refuses an encrypted document, asking for the password', async () => {
    const error = await refusalOf(inputOf([document_(await encryptedPdf())]), byInterval(2));
    expect(error.kind).toBe('PasswordRequired');
    expect(error.detail).toEqual({});
  });

  /**
   * Damaged documents, and where the damage is.
   *
   * Each stage is reachable, and each is reached by a different kind of real damage. The
   * stage is what FR-703 counts: a thousand failures at `cross-reference-table` and none at
   * `header` says something about the files people bring, and a stage that was guessed says
   * nothing at all.
   */
  it.each([
    ['bytes that are not a PDF', () => Promise.resolve(notAPdf()), 'header'],
    ['an empty file', () => Promise.resolve(emptyBytes()), 'header'],
    ['a header with nothing behind it', () => Promise.resolve(headerOnly()), 'page-tree'],
    ['a truncated document', () => truncatedPdf(0.6), 'cross-reference-table'],
    ['a document cut just short', () => truncatedPdf(0.9), 'cross-reference-table'],
  ])('refuses %s as damaged', async (_label, makeBytes, stage) => {
    const error = await refusalOf(inputOf([document_(await makeBytes())]), byInterval(2));
    expect(error.kind).toBe('CorruptDocument');
    expect(error.detail).toEqual({ stage });
  });

  it('refuses a damaged document rather than splitting what it could read', async () => {
    // The reason `throwOnInvalidObject` is set, same as merge: pdf-lib's default is to warn,
    // guess at the broken object's extent and carry on, which turns a truncated input into
    // finished pieces with damage in the middle and nothing said about it.
    await expect(
      splitPdf.run(
        inputOf([document_(await truncatedPdf(0.6))]),
        byInterval(1),
        recordingContext().ctx,
      ),
    ).rejects.toThrow();
  });

  it('refuses with a kind from the taxonomy and nothing else', async () => {
    const error = await refusalOf(inputOf([document_(notAPdf())]), byInterval(2));
    expect(isToolError(error)).toBe(true);
  });
});

// --- Cancellation --------------------------------------------------------------------------

describe('cancellation', () => {
  it('stops part-way through, and does not report a failure', async () => {
    const source = await numberedPdf(12);
    const controller = new AbortController();
    const progress: ToolProgress[] = [];

    // Cancel once the third piece has been written: part-way, with work done and work left,
    // which is the only interesting moment to cancel at.
    const cancellingCtx: ToolContext = {
      signal: controller.signal,
      onProgress: (report) => {
        progress.push(report);
        if (report.determinacy === 'determinate' && report.completed === 3) controller.abort();
      },
    };

    await expect(
      splitPdf.run(inputOf([document_(source)]), byInterval(1), cancellingCtx),
    ).rejects.toThrow();

    // It stopped where it was asked to rather than finishing the remaining nine.
    const last = progress.filter((report) => report.determinacy === 'determinate').at(-1);
    expect(last?.determinacy === 'determinate' && last.completed).toBe(3);
  });

  it('does not refuse with a taxonomy error when it was cancelled', async () => {
    // Cancellation is not a failure, and the taxonomy has no kind for it.
    const thrown = await splitPdf
      .run(inputOf([document_(await numberedPdf(4))]), byInterval(1), {
        signal: AbortSignal.abort(),
        onProgress: () => {},
      })
      .catch((error: unknown) => error);
    expect(thrown).not.toBeInstanceOf(ToolErrorException);
  });

  it('stops before copying anything when the signal is already set', async () => {
    const progress: ToolProgress[] = [];
    await expect(
      splitPdf.run(inputOf([document_(await numberedPdf(6))]), byInterval(2), {
        signal: AbortSignal.abort(),
        onProgress: (report) => progress.push(report),
      }),
    ).rejects.toThrow();

    expect(progress.filter((report) => report.determinacy === 'determinate')).toHaveLength(0);
  });

  it('stops before packing an archive it was asked to stop making', async () => {
    const controller = new AbortController();
    const progress: ToolProgress[] = [];
    const ctx: ToolContext = {
      signal: controller.signal,
      onProgress: (report) => {
        progress.push(report);
        // The last piece is done; the archive is the one step left.
        if (report.determinacy === 'determinate' && report.completed === 4) controller.abort();
      },
    };

    await expect(
      splitPdf.run(inputOf([document_(await numberedPdf(4))]), byInterval(1, 'archive'), ctx),
    ).rejects.toThrow();

    // No `assemble` report: it never got there.
    expect(progress.filter((report) => report.stage === 'assemble')).toHaveLength(0);
  });

  /**
   * End to end, through the worker side of the bridge.
   *
   * The unit assertions above say the tool throws. What a user experiences is what
   * `serveToolModule` reports, and the contract is that a cancelled run settles as
   * `aborted` — not as a failure with a borrowed kind. That needs the real server rather
   * than a stub.
   */
  it('settles as aborted, not as a failure, through the worker server', async () => {
    const source = await numberedPdf(12);
    const sent: WorkerMessage[] = [];
    let listener: ((event: WorkerMessageEvent) => void) | undefined;

    const port: WorkerSelfPort = {
      postMessage: (message: unknown) => {
        const sentMessage = message as WorkerMessage;
        sent.push(sentMessage);
        // Delivered from inside the progress message rather than after an await, because
        // twelve small pieces are written faster than a queued abort can reach them — and
        // this is the moment a user actually presses cancel.
        if (
          sentMessage.type === 'progress' &&
          sentMessage.progress.determinacy === 'determinate' &&
          sentMessage.progress.completed === 1
        ) {
          listener?.({ data: { type: 'abort', runId: 'r1' } });
        }
      },
      addEventListener: (_type, candidate) => {
        listener = candidate;
      },
      removeEventListener: () => {
        listener = undefined;
      },
    };

    const stop = serveToolModule(splitPdf, port);
    expect(sent).toEqual([{ type: 'ready' }]);

    listener?.({
      data: {
        type: 'run',
        runId: 'r1',
        input: inputOf([document_(source)]),
        options: byInterval(1),
      },
    });

    await vi.waitFor(() => {
      expect(
        sent.some((m) => m.type === 'aborted' || m.type === 'completed' || m.type === 'failed'),
      ).toBe(true);
    });

    const settlement = sent.find(
      (m) => m.type === 'aborted' || m.type === 'completed' || m.type === 'failed',
    );
    expect(settlement?.type).toBe('aborted');
    stop();
  });
});

// --- INV-1: a tool is (buffers, options) => buffers -------------------------------------

describe('INV-1', () => {
  const here = join(process.cwd(), 'packages/tools-client/src');

  /**
   * The source with its comments removed.
   *
   * Necessary rather than fastidious: these files' documentation discusses documents, names
   * and uploads at length, and a scan that read prose would call that a DOM access.
   * Approximate by design — it is a regex, not a parser — because the real boundary is the
   * `no-restricted-globals` rule in `eslint.config.mjs`. This scan exists to state the
   * invariant where someone reading the tests will see it.
   */
  const codeOf = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

  const sources = readdirSync(join(here, 'split-pdf'))
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => ({ name, text: readFileSync(join(here, 'split-pdf', name), 'utf8') }))
    .map(({ name, text }) => ({ name, text, code: codeOf(text) }));

  it('reads its own sources, so an empty scan cannot pass', () => {
    expect(sources.length).toBeGreaterThanOrEqual(5);
    expect(sources.map((source) => source.name)).toContain('split-pdf.ts');
    expect(sources.map((source) => source.name)).toContain('bookmarks.ts');
  });

  it.each([
    ['@misterpdf/ui'],
    ['@misterpdf/config'],
    ['@misterpdf/engines'],
    ['@misterpdf/web'],
    ['@misterpdf/api'],
  ])('imports nothing from %s', (specifier) => {
    for (const source of sources) {
      expect(source.text, source.name).not.toContain(`from '${specifier}`);
    }
  });

  /**
   * INV-1's allowance, as it now stands, and the bound on it.
   *
   * The invariant was written as "core only", and this is the one documented widening:
   * `@misterpdf/archive` is a leaf whose own allowance is core alone, so the transitive
   * closure of what a tool can reach is still the contract plus a compression library.
   * It exists because split and result delivery both had to pack a ZIP and are forbidden
   * from importing each other (D-10).
   *
   * The second assertion is what keeps the widening from growing: if `packages/archive`
   * ever acquires an import of its own, this fails here rather than being noticed later.
   */
  const ALLOWED_INTERNAL = ['@misterpdf/core', '@misterpdf/archive'];

  it('imports no internal package but core and archive', () => {
    for (const source of sources) {
      for (const match of source.text.matchAll(/from '(@misterpdf\/[^']+)'/g)) {
        expect(ALLOWED_INTERNAL, source.name).toContain(match[1]);
      }
    }
  });

  it('reaches nothing further through the one package it is allowed besides core', () => {
    const archive = join(process.cwd(), 'packages/archive/src');
    for (const name of readdirSync(archive).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))) {
      const text = readFileSync(join(archive, name), 'utf8');
      for (const match of text.matchAll(/from '(@misterpdf\/[^']+)'/g)) {
        expect(match[1], `packages/archive/${name}`).toBe('@misterpdf/core');
      }
    }
  });

  it('climbs out of no package with a relative path', () => {
    for (const source of sources) {
      expect(source.text, source.name).not.toMatch(/from '\.\.\/\.\.\//);
    }
  });

  it('shares no code with Merge PDF', () => {
    // The point of the exercise: split is standalone, so that the abstraction the two of
    // them want can be derived from two real implementations rather than guessed at from
    // one. A relative import of the merge directory would quietly end that.
    //
    // The scan is of the code with comments stripped, because these files *discuss* merge
    // at length — the duplication is the subject of the exercise and saying so is the
    // point. What must not appear is an import.
    for (const source of sources) {
      expect(source.code, source.name).not.toContain('merge-pdf');
      expect(source.text, source.name).not.toMatch(/from '[^']*merge[^']*'/);
    }
  });

  /**
   * FR-100 and the product's privacy claim, proved rather than asserted.
   *
   * Two halves, because each misses what the other catches. The scan finds a network call
   * written into the tool; the stubs below find one made by anything the tool reaches,
   * pdf-lib and fflate included. Neither alone is evidence.
   */
  it('names no way of reaching the network', () => {
    for (const source of sources) {
      expect(source.code, source.name).not.toMatch(/\bfetch\s*\(/);
      expect(source.code, source.name).not.toMatch(
        /XMLHttpRequest|sendBeacon|WebSocket|EventSource/,
      );
    }
  });

  it('names no way of reaching storage or the DOM', () => {
    for (const source of sources) {
      expect(source.code, source.name).not.toMatch(
        /localStorage|sessionStorage|indexedDB|\bcaches\b/,
      );
      expect(source.code, source.name).not.toMatch(/\bwindow\.|\bnavigator\.|\bglobalThis\b/);
    }
  });

  it('strips comments before scanning, and still sees the code', () => {
    // Without this the scan above could pass by stripping everything.
    const split = sources.find((source) => source.name === 'split-pdf.ts');
    expect(split?.code).toContain('PDFDocument.load');
    expect(split?.code).not.toContain('load-bearing');
  });
});

// --- INV-6: nothing about the file leaves the device -------------------------------------

describe('INV-6', () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    // `vi.stubGlobal` rather than assignment: Node defines `navigator` as a getter-only
    // global, and assigning to it throws. Records and returns rather than throwing — a
    // literal throw in this package is a lint error, for the good reason that it is how an
    // unclassified failure gets invented.
    const record = (name: string) => () => {
      calls.push(name);
    };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) {
      vi.stubGlobal(name, vi.fn(record(name)));
    }
    vi.stubGlobal('navigator', { sendBeacon: vi.fn(record('sendBeacon')) });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is watching something, so an empty call list means something', () => {
    // A stub nothing can reach would make every assertion below vacuous. The request never
    // leaves the stub, which is why the address is not something that could be configurable.
    void globalThis.fetch('https://example.invalid'); // config-exempt: RFC 2606 reserved TLD, never resolves
    expect(calls).toEqual(['fetch']);
  });

  it('makes no network request while splitting', async () => {
    await splitPdf.run(
      inputOf([document_(await numberedPdf(6), 'confidential-contract.pdf')]),
      byInterval(2),
      recordingContext().ctx,
    );
    expect(calls).toEqual([]);
  });

  it('makes no network request while packing an archive', async () => {
    // The archive path pulls in a second dependency, so it is watched separately.
    await splitPdf.run(
      inputOf([document_(await numberedPdf(6), 'confidential-contract.pdf')]),
      byInterval(2, 'archive'),
      recordingContext().ctx,
    );
    expect(calls).toEqual([]);
  });

  it('makes no network request while refusing a damaged document', async () => {
    // The failure path is the one that tends to acquire a reporting call.
    await splitPdf
      .run(
        inputOf([document_(await truncatedPdf(0.6), 'confidential-contract.pdf')]),
        byInterval(2),
        recordingContext().ctx,
      )
      .catch(() => undefined);
    expect(calls).toEqual([]);
  });

  /**
   * SEC-11 and FR-720: no file name, file content or document metadata in an error.
   *
   * `Safe<D>` already makes a free-form string in a detail a compile error, so this cannot
   * fail while the types hold. It is here because the guarantee is the product's, not
   * TypeScript's: a future kind carrying a `string` would compile and this would fail.
   */
  it('carries no file name or content in what it refuses with', async () => {
    const name = 'patient-record-2026.pdf';
    const marker = 'MISTERPDF-CONTENT-MARKER';
    const bytes = new TextEncoder().encode(`%PDF-1.7\n${marker}`);

    const error = await refusalOf(inputOf([document_(bytes, name)]), byInterval(2));
    const serialised = JSON.stringify(error);

    expect(serialised).not.toContain(name);
    expect(serialised).not.toContain('patient-record');
    expect(serialised).not.toContain(marker);
    expect(serialised).not.toContain('.pdf');
  });

  /**
   * A bookmark title is document metadata, and it is used in a suggested name.
   *
   * That is a judgement rather than an oversight — see `fileLabel` in `options.ts` — and it
   * rests on a suggested name going only to the user's own save dialog. What must hold is
   * that it never reaches a refusal, which is what this asserts, with a title distinctive
   * enough that a substring match means something.
   */
  it('carries no bookmark title in what it refuses with', async () => {
    const title = 'MISTERPDF-TITLE-MARKER';
    const source = await withOutline([100, 101, 102], [{ page: 1, title }]);

    // A refusal from a document that has the title in it: the range is out of bounds.
    const error = await refusalOf(
      inputOf([document_(source, 'medical.pdf')]),
      byRanges([{ from: 1, to: 99 }]),
    );

    expect(JSON.stringify(error)).not.toContain('MISTERPDF-TITLE-MARKER');
  });

  it('carries no file name in the message of the exception it throws', async () => {
    // `ToolErrorException` sets `message` to the stable API code and nothing else, because a
    // free-form message is where a file name ends up in a stack trace.
    const thrown = await splitPdf
      .run(
        inputOf([document_(notAPdf(), 'board-minutes-confidential.pdf')]),
        byInterval(2),
        recordingContext().ctx,
      )
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(ToolErrorException);
    const message = thrown instanceof Error ? thrown.message : '';
    expect(message).not.toContain('board-minutes');
    expect(message).not.toContain('.pdf');
  });
});
