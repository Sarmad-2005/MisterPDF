/**
 * Remove pages — FR-103.
 *
 * The pages are checked by reading the result back and comparing its page widths against the
 * source's, which is what `numberedPdf` exists for: page *n* has width `99 + n`, so an
 * assertion reads as the page numbers a user would have pointed at. "Three pages came out" is
 * not the claim worth testing — "pages 1, 2 and 5 came out, and page 3 did not" is.
 *
 * The off-by-one cases are weighted deliberately. Removal is the one operation in Batch A
 * that cannot be undone from the result, so the failure that matters is not a crash but a
 * finished document with the wrong page missing.
 *
 * The INV-1 and INV-6 blocks at the bottom are generated (D-13).
 */

import { describe, expect, it } from 'vitest';
import type { ToolError } from '@misterpdf/core';

import {
  emptyBytes,
  encryptedPdf,
  headerOnly,
  notAPdf,
  numberedPdf,
  onePagePdf,
  pageWidthsOf,
  truncatedPdf,
} from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { removePages, type RemovePagesOptions } from './remove-pages.js';

/** Run over a document of `pages` numbered pages, removing `remove`. */
async function removing(
  pages: number,
  remove: readonly number[],
): Promise<readonly number[]> {
  const { ctx } = recordingContext();
  const output = await removePages.run(
    inputOf([document_(await numberedPdf(pages))]),
    { pages: remove },
    ctx,
  );
  const first = output.documents[0];
  expect(first).toBeDefined();
  if (first === undefined) return [];
  return pageWidthsOf(first.bytes);
}

/** The refusal from a run that should not have produced a document. */
async function refusal(
  bytes: Uint8Array,
  options: RemovePagesOptions,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(removePages, inputOf([document_(bytes)]), options, signal);
}

describe('removing pages', () => {
  it('keeps every page that was not chosen, in document order', () => {
    // Page 3 (width 102) and page 5 (width 104) removed from five.
    return expect(removing(5, [2, 4])).resolves.toEqual([100, 101, 103]);
  });

  it('removes the first page without taking the second with it', () => {
    return expect(removing(4, [0])).resolves.toEqual([101, 102, 103]);
  });

  it('removes the last page without taking the one before it', () => {
    return expect(removing(4, [3])).resolves.toEqual([100, 101, 102]);
  });

  it('removes two adjacent pages without re-indexing between them', () => {
    // The bug this tool is written to make unreachable: remove page 2, the old page 3
    // becomes page 2, and removing "page 3" next takes what was page 4.
    return expect(removing(5, [1, 2])).resolves.toEqual([100, 103, 104]);
  });

  it('removes non-adjacent pages, which is where a backwards loop is usually wrong', () => {
    return expect(removing(6, [1, 3, 5])).resolves.toEqual([100, 102, 104]);
  });

  it('treats a repeated page as one removal', () => {
    // Two overlapping ranges from a programmatic caller (FR-601) produce this.
    return expect(removing(4, [1, 1, 1])).resolves.toEqual([100, 102, 103]);
  });

  it('ignores the order the pages were chosen in', () => {
    return expect(removing(5, [4, 0, 2])).resolves.toEqual([101, 103]);
  });

  it('removes nine of ten without losing the tenth', () => {
    return expect(removing(10, [0, 1, 2, 3, 4, 5, 6, 7, 8])).resolves.toEqual([109]);
  });
});

describe('what it refuses', () => {
  it('refuses an empty selection', async () => {
    const error = await refusal(await numberedPdf(3), { pages: [] });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
  });

  it('refuses a page the document has not got', async () => {
    const error = await refusal(await numberedPdf(3), { pages: [3] });
    expect(error?.detail).toEqual({ expectation: 'page-selection' });
  });

  it('refuses a negative page', async () => {
    const error = await refusal(await numberedPdf(3), { pages: [-1] });
    expect(error?.kind).toBe('InvalidInput');
  });

  it('refuses removing every page', async () => {
    // A PDF with no pages is a file no reader opens. The user is owed the instruction, not
    // the artefact.
    const error = await refusal(await numberedPdf(3), { pages: [0, 1, 2] });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
  });

  it('refuses removing the only page of a one-page document', async () => {
    const error = await refusal(await onePagePdf(), { pages: [0] });
    expect(error?.kind).toBe('InvalidInput');
  });

  it('refuses more than one document', async () => {
    // There is no reading of "remove pages 2 to 4 from these three documents" as one
    // operation: the page numbers would refer to three different documents.
    const error = await refusalOf(
      removePages,
      inputOf([document_(await numberedPdf(3)), document_(await numberedPdf(3))]),
      { pages: [0] },
    );
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'file-selection' } });
  });

  it('refuses no documents at all', async () => {
    const error = await refusalOf(removePages, inputOf([]), { pages: [0] });
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      removePages,
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { pages: [0] },
    );
    expect(error).toEqual({
      kind: 'UnsupportedFormat',
      detail: { detected: 'jpg', accepted: ['pdf'] },
    });
  });

  it('asks for the password of an encrypted document', async () => {
    // FR-117, LEG-04: there is a corrective action, so `Internal` would be telling the user
    // the fault is ours.
    const error = await refusal(await encryptedPdf(), { pages: [0] });
    expect(error).toEqual({ kind: 'PasswordRequired', detail: {} });
  });

  it('calls a damaged document damaged, and says where', async () => {
    const error = await refusal(await truncatedPdf(), { pages: [0] });
    expect(error?.kind).toBe('CorruptDocument');
  });

  it('calls a header with nothing behind it damaged rather than ours', async () => {
    // Loads cleanly and fails on the page-tree walk, which is why `openSingleDocument`
    // guards `getPageCount` separately.
    const error = await refusal(headerOnly(), { pages: [0] });
    expect(error).toEqual({ kind: 'CorruptDocument', detail: { stage: 'page-tree' } });
  });

  it('refuses an empty file', async () => {
    const error = await refusal(emptyBytes(), { pages: [0] });
    expect(error?.kind).toBeDefined();
  });

  it('carries nothing from the document in any refusal', async () => {
    // SEC-11, FR-720. Every detail is an enumerated literal, which `Safe<D>` enforces at the
    // type level; this is the runtime half.
    const error = await refusal(await truncatedPdf(), { pages: [0] });
    expect(JSON.stringify(error)).not.toContain('input.pdf');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    // `refusalOf` returns `undefined` for anything that is not a `ToolErrorException`, and
    // an abort is not a failure — the taxonomy has no kind for it.
    const error = await refusal(await numberedPdf(5), { pages: [1] }, controller.signal);
    expect(error).toBeUndefined();
  });
});

describe('what it reports', () => {
  it('reports the copy determinately and the write indeterminately', async () => {
    const { ctx, progress } = recordingContext();
    await removePages.run(inputOf([document_(await numberedPdf(5))]), { pages: [0] }, ctx);

    // UI-04: determinate where progress is measurable. The kept-page count is known before
    // any copying starts; writing the output is one opaque call.
    const process = progress.filter((report) => report.stage === 'process');
    expect(process.length).toBeGreaterThan(0);
    expect(process.every((report) => report.determinacy === 'determinate')).toBe(true);

    const assemble = progress.filter((report) => report.stage === 'assemble');
    expect(assemble).toEqual([{ determinacy: 'indeterminate', stage: 'assemble' }]);
  });

  it('counts the pages it kept, not the pages it was given', async () => {
    const { ctx, progress } = recordingContext();
    await removePages.run(inputOf([document_(await numberedPdf(5))]), { pages: [0, 1] }, ctx);
    const last = progress.filter((report) => report.stage === 'process').at(-1);
    expect(last).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 3,
      total: 3,
    });
  });
});

describe('what it calls the result', () => {
  it('derives the name from the input', async () => {
    const { ctx } = recordingContext();
    const output = await removePages.run(
      inputOf([document_(await numberedPdf(3), 'invoice-january.pdf')]),
      { pages: [1] },
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('invoice-january-pages-removed.pdf');
    expect(output.documents[0]?.format).toBe('pdf');
  });

  it('returns exactly one document', async () => {
    const { ctx } = recordingContext();
    const output = await removePages.run(
      inputOf([document_(await numberedPdf(5))]),
      { pages: [0, 2] },
      ctx,
    );
    expect(output.documents).toHaveLength(1);
  });
});

describeToolInvariants({
  directory: 'remove-pages',
  shared: ['pdf-lib'],
  run: async () => {
    const { ctx } = recordingContext();
    return removePages.run(inputOf([document_(await numberedPdf(3))]), { pages: [1] }, ctx);
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return removePages.run(inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]), { pages: [0] }, ctx);
  },
});
