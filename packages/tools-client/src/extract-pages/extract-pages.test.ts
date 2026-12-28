/**
 * Extract pages — FR-104.
 *
 * Two output shapes, so the suite is in two halves. The `single` half asserts that the pages
 * come out in document order whatever order they were chosen in — extract chooses *which*
 * pages, and FR-105 is the tool that chooses the order, which is a distinction worth holding
 * because `[5, 2]` is a perfectly reasonable thing for a grid to hand over.
 *
 * The `separate` half asserts the piece names, because those are the whole of the user's
 * experience of it: a folder of files called `document.pdf`, `document (1).pdf` is the failure
 * mode, and `report-page-3.pdf` sorting back into page order is the thing that prevents it.
 *
 * The INV-1 and INV-6 blocks at the bottom are generated (D-13).
 */

import { describe, expect, it } from 'vitest';
import type { ToolError } from '@misterpdf/core';

import {
  encryptedPdf,
  headerOnly,
  notAPdf,
  numberedPdf,
  pageWidthsOf,
  truncatedPdf,
} from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { extractPages, type ExtractPagesOptions } from './extract-pages.js';

/**
 * The output cap, as the tool receives it.
 *
 * A required option with no default (DC-09, INV-4), so every call names one. High enough not
 * to interfere with any case that is not about the cap itself.
 */
const MANY = 500;

/** Run, asking for one document. */
async function extractingOne(
  pages: number,
  chosen: readonly number[],
): Promise<readonly number[]> {
  const { ctx } = recordingContext();
  const output = await extractPages.run(
    inputOf([document_(await numberedPdf(pages))]),
    { output: 'single', pages: chosen },
    ctx,
  );
  expect(output.documents).toHaveLength(1);
  const first = output.documents[0];
  if (first === undefined) return [];
  return pageWidthsOf(first.bytes);
}

async function refusal(
  bytes: Uint8Array,
  options: ExtractPagesOptions,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(extractPages, inputOf([document_(bytes)]), options, signal);
}

describe('one PDF of the chosen pages', () => {
  it('holds exactly the chosen pages', () => {
    return expect(extractingOne(5, [1, 3])).resolves.toEqual([101, 103]);
  });

  it('puts them in document order whatever order they were chosen in', () => {
    // The grid can hand over `[4, 1]`; which pages is extract's question and in what order is
    // FR-105's.
    return expect(extractingOne(5, [4, 1])).resolves.toEqual([101, 104]);
  });

  it('takes a repeated page once', () => {
    return expect(extractingOne(5, [2, 2])).resolves.toEqual([102]);
  });

  it('extracts the first page and the last page', async () => {
    await expect(extractingOne(4, [0])).resolves.toEqual([100]);
    await expect(extractingOne(4, [3])).resolves.toEqual([103]);
  });

  it('extracts the whole document when every page is chosen', () => {
    // A copy of itself, and a legitimate thing to ask for — unlike removing every page, which
    // would leave nothing behind.
    return expect(extractingOne(3, [0, 1, 2])).resolves.toEqual([100, 101, 102]);
  });

  it('is named after the input', async () => {
    const { ctx } = recordingContext();
    const output = await extractPages.run(
      inputOf([document_(await numberedPdf(3), 'report.pdf')]),
      { output: 'single', pages: [1] },
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('report-extracted.pdf');
    expect(output.documents[0]?.format).toBe('pdf');
  });
});

describe('one PDF per chosen page', () => {
  it('returns one document per page, each holding that page', async () => {
    const { ctx } = recordingContext();
    const output = await extractPages.run(
      inputOf([document_(await numberedPdf(5))]),
      { output: 'separate', pages: [0, 2, 4], delivery: 'files', maxDocuments: MANY },
      ctx,
    );
    expect(output.documents).toHaveLength(3);
    for (const [index, width] of [100, 102, 104].entries()) {
      const piece = output.documents[index];
      expect(piece).toBeDefined();
      if (piece === undefined) continue;
      await expect(pageWidthsOf(piece.bytes)).resolves.toEqual([width]);
    }
  });

  it('names each piece after the page the user counted', async () => {
    // Zero-based inside, one-based in the name. `page-3` rather than a bare `3`, because a
    // number at the end of a file name reads as a copy counter.
    const { ctx } = recordingContext();
    const output = await extractPages.run(
      inputOf([document_(await numberedPdf(5), 'report.pdf')]),
      { output: 'separate', pages: [0, 2, 4], delivery: 'files', maxDocuments: MANY },
      ctx,
    );
    expect(output.documents.map((piece) => piece.suggestedName)).toEqual([
      'report-page-1.pdf',
      'report-page-3.pdf',
      'report-page-5.pdf',
    ]);
  });

  it('packs them into one archive when asked to', async () => {
    const { ctx } = recordingContext();
    const output = await extractPages.run(
      inputOf([document_(await numberedPdf(4), 'report.pdf')]),
      { output: 'separate', pages: [1, 2], delivery: 'archive', maxDocuments: MANY },
      ctx,
    );
    expect(output.documents).toHaveLength(1);
    const archive = output.documents[0];
    expect(archive?.format).toBe('zip');
    expect(archive?.suggestedName).toBe('report-extracted.zip');
    if (archive === undefined) return;
    // The names inside the archive are the piece names, so the pieces still sort into page
    // order once the user has unpacked it. Read back with fflate directly, as split's suite
    // does: `packages/archive` packs and does not unpack, because nothing in the product
    // needs to.
    const { unzipSync } = await import('fflate');
    expect(Object.keys(unzipSync(archive.bytes))).toEqual([
      'report-page-2.pdf',
      'report-page-3.pdf',
    ]);
  });

  it('refuses more pieces than the device is budgeted to hold', async () => {
    // HW-02, and refused before any of them is built: a run that fails on the last page has
    // already spent the memory.
    const error = await refusal(await numberedPdf(10), {
      output: 'separate',
      pages: [0, 1, 2, 3],
      delivery: 'files',
      maxDocuments: 3,
    });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
  });

  it('measures the cap against the selection, not against the document', async () => {
    // Extracting 2 pages out of 50 is 2 documents. A cap read against the input length would
    // refuse it.
    const { ctx } = recordingContext();
    const output = await extractPages.run(
      inputOf([document_(await numberedPdf(50))]),
      { output: 'separate', pages: [0, 1], delivery: 'files', maxDocuments: 3 },
      ctx,
    );
    expect(output.documents).toHaveLength(2);
  });

  it('allows exactly the cap', async () => {
    const { ctx } = recordingContext();
    const output = await extractPages.run(
      inputOf([document_(await numberedPdf(5))]),
      { output: 'separate', pages: [0, 1, 2], delivery: 'files', maxDocuments: 3 },
      ctx,
    );
    expect(output.documents).toHaveLength(3);
  });
});

describe('what it refuses', () => {
  it('refuses an empty selection in either shape', async () => {
    expect((await refusal(await numberedPdf(3), { output: 'single', pages: [] }))?.detail).toEqual({
      expectation: 'page-selection',
    });
    expect(
      (
        await refusal(await numberedPdf(3), {
          output: 'separate',
          pages: [],
          delivery: 'files',
          maxDocuments: MANY,
        })
      )?.kind,
    ).toBe('InvalidInput');
  });

  it('refuses a page the document has not got', async () => {
    const error = await refusal(await numberedPdf(3), { output: 'single', pages: [3] });
    expect(error?.kind).toBe('InvalidInput');
  });

  it('refuses more than one document', async () => {
    const error = await refusalOf(
      extractPages,
      inputOf([document_(await numberedPdf(3)), document_(await numberedPdf(3))]),
      { output: 'single', pages: [0] },
    );
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      extractPages,
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { output: 'single', pages: [0] },
    );
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('asks for the password of an encrypted document', async () => {
    expect(
      (await refusal(await encryptedPdf(), { output: 'single', pages: [0] }))?.kind,
    ).toBe('PasswordRequired');
  });

  it('calls a damaged document damaged', async () => {
    expect((await refusal(await truncatedPdf(), { output: 'single', pages: [0] }))?.kind).toBe(
      'CorruptDocument',
    );
    expect((await refusal(headerOnly(), { output: 'single', pages: [0] }))?.kind).toBe(
      'CorruptDocument',
    );
  });

  it('carries nothing from the document in a refusal', async () => {
    const error = await refusal(await truncatedPdf(), { output: 'single', pages: [0] });
    expect(JSON.stringify(error)).not.toContain('input.pdf');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await refusal(
      await numberedPdf(5),
      { output: 'separate', pages: [0, 1], delivery: 'files', maxDocuments: MANY },
      controller.signal,
    );
    expect(error).toBeUndefined();
  });
});

describe('what it reports', () => {
  it('counts the pieces as it builds them', async () => {
    const { ctx, progress } = recordingContext();
    await extractPages.run(
      inputOf([document_(await numberedPdf(5))]),
      { output: 'separate', pages: [0, 1, 2], delivery: 'files', maxDocuments: MANY },
      ctx,
    );
    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 3,
      total: 3,
    });
  });

  it('reports the packing as its own indeterminate stage', async () => {
    const { ctx, progress } = recordingContext();
    await extractPages.run(
      inputOf([document_(await numberedPdf(3))]),
      { output: 'separate', pages: [0, 1], delivery: 'archive', maxDocuments: MANY },
      ctx,
    );
    expect(progress.filter((report) => report.stage === 'assemble')).toEqual([
      { determinacy: 'indeterminate', stage: 'assemble' },
    ]);
  });

  it('does not report an assemble stage it never reached, when delivering files', async () => {
    const { ctx, progress } = recordingContext();
    await extractPages.run(
      inputOf([document_(await numberedPdf(3))]),
      { output: 'separate', pages: [0], delivery: 'files', maxDocuments: MANY },
      ctx,
    );
    // There is no packing step on this path, so claiming one would be describing work that
    // did not happen (UI-04).
    expect(progress.filter((report) => report.stage === 'assemble')).toEqual([]);
  });
});

describeToolInvariants({
  directory: 'extract-pages',
  shared: ['pdf-lib', 'packing'],
  run: async () => {
    const { ctx } = recordingContext();
    return extractPages.run(
      inputOf([document_(await numberedPdf(3))]),
      { output: 'separate', pages: [0, 1], delivery: 'archive', maxDocuments: MANY },
      ctx,
    );
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return extractPages.run(
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { output: 'single', pages: [0] },
      ctx,
    );
  },
});
