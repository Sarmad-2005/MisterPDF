/**
 * Organize pages — FR-105.
 *
 * Two things are worth testing here and the first one is not the reordering. It is that an
 * order which is *almost* valid is refused: `[0, 0, 1]` over three pages is in bounds and the
 * right length, and it produces a finished document with one page twice and another missing —
 * which looks right until the user counts. A tool that silently loses a page of somebody's
 * contract is worse than one that refuses to run, so the case below that asserts the weaker
 * check would have let it through is the point of the file.
 *
 * The second is that the order comes out as given rather than sorted, which is the one page
 * list in Batch A where order is the entire meaning.
 *
 * The INV-1 and INV-6 blocks at the bottom are generated (D-13).
 */

import { describe, expect, it } from 'vitest';
import { checkPageSelection, type ToolError } from '@misterpdf/core';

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
import { organizePages, type OrganizePagesOptions } from './organize-pages.js';

/** Run over a document of `pages` numbered pages, arranged as `order`. */
async function arranging(pages: number, order: readonly number[]): Promise<readonly number[]> {
  const { ctx } = recordingContext();
  const output = await organizePages.run(
    inputOf([document_(await numberedPdf(pages))]),
    { order },
    ctx,
  );
  const first = output.documents[0];
  expect(first).toBeDefined();
  if (first === undefined) return [];
  return pageWidthsOf(first.bytes);
}

async function refusal(
  bytes: Uint8Array,
  options: OrganizePagesOptions,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(organizePages, inputOf([document_(bytes)]), options, signal);
}

describe('rearranging', () => {
  it('puts the pages in the order it was given', () => {
    return expect(arranging(3, [2, 0, 1])).resolves.toEqual([102, 100, 101]);
  });

  it('reverses a document', () => {
    return expect(arranging(5, [4, 3, 2, 1, 0])).resolves.toEqual([104, 103, 102, 101, 100]);
  });

  it('moves one page to the front and keeps the others in order', () => {
    // The commonest real use: a cover page that ended up last.
    return expect(arranging(4, [3, 0, 1, 2])).resolves.toEqual([103, 100, 101, 102]);
  });

  it('interleaves, which is what a two-sided scan needs', () => {
    // Pages 1,3,5 then 2,4,6 rearranged back into 1..6 is the fix for a duplex scan done in
    // two passes, and it is the arrangement a sort would destroy.
    return expect(arranging(6, [0, 3, 1, 4, 2, 5])).resolves.toEqual([100, 103, 101, 104, 102, 105]);
  });

  it('does not sort the order it was given', () => {
    // The one page list in Batch A that is not normalised. If this ever starts passing with
    // a sorted result, the tool has become a very slow copy.
    return expect(arranging(3, [1, 2, 0])).resolves.toEqual([101, 102, 100]);
  });

  it('accepts the order the document is already in, producing a copy of itself', () => {
    // For the reason merge accepts one document: a programmatic caller (FR-601) should not
    // have to diff before it can call.
    return expect(arranging(3, [0, 1, 2])).resolves.toEqual([100, 101, 102]);
  });

  it('rearranges a one-page document', () => {
    return expect(arranging(1, [0])).resolves.toEqual([100]);
  });
});

describe('what it refuses', () => {
  it('refuses an order that repeats a page, which the weaker check would allow', async () => {
    // The case this tool's stronger check exists for. Asserting both halves, because the
    // value is in the difference between them.
    expect(checkPageSelection([0, 0, 1], 3)).toBeUndefined();
    const error = await refusal(await numberedPdf(3), { order: [0, 0, 1] });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
  });

  it('refuses an order that drops a page', async () => {
    const error = await refusal(await numberedPdf(3), { order: [0, 1] });
    expect(error?.detail).toEqual({ expectation: 'page-selection' });
  });

  it('refuses an order longer than the document', async () => {
    const error = await refusal(await numberedPdf(3), { order: [0, 1, 2, 2] });
    expect(error?.kind).toBe('InvalidInput');
  });

  it('refuses an order naming a page the document has not got', async () => {
    const error = await refusal(await numberedPdf(3), { order: [0, 1, 3] });
    expect(error?.kind).toBe('InvalidInput');
  });

  it('refuses an empty order', async () => {
    const error = await refusal(await numberedPdf(3), { order: [] });
    expect(error?.kind).toBe('InvalidInput');
  });

  it('refuses more than one document', async () => {
    const error = await refusalOf(
      organizePages,
      inputOf([document_(await numberedPdf(2)), document_(await numberedPdf(2))]),
      { order: [1, 0] },
    );
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      organizePages,
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { order: [0] },
    );
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('asks for the password of an encrypted document', async () => {
    expect((await refusal(await encryptedPdf(), { order: [0] }))?.kind).toBe('PasswordRequired');
  });

  it('calls a damaged document damaged', async () => {
    expect((await refusal(await truncatedPdf(), { order: [0, 1, 2] }))?.kind).toBe(
      'CorruptDocument',
    );
    expect((await refusal(headerOnly(), { order: [0] }))?.kind).toBe('CorruptDocument');
  });

  it('carries nothing from the document in a refusal', async () => {
    const error = await refusal(await truncatedPdf(), { order: [0] });
    expect(JSON.stringify(error)).not.toContain('input.pdf');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await refusal(await numberedPdf(3), { order: [2, 1, 0] }, controller.signal);
    expect(error).toBeUndefined();
  });
});

describe('what it reports and what it calls the result', () => {
  it('reports the copy determinately against the page count', async () => {
    const { ctx, progress } = recordingContext();
    await organizePages.run(inputOf([document_(await numberedPdf(4))]), { order: [3, 2, 1, 0] }, ctx);
    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 4,
      total: 4,
    });
    expect(progress.filter((report) => report.stage === 'assemble')).toEqual([
      { determinacy: 'indeterminate', stage: 'assemble' },
    ]);
  });

  it('derives the name from the input', async () => {
    const { ctx } = recordingContext();
    const output = await organizePages.run(
      inputOf([document_(await numberedPdf(2), 'chapters.pdf')]),
      { order: [1, 0] },
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('chapters-organized.pdf');
    expect(output.documents).toHaveLength(1);
  });
});

describeToolInvariants({
  directory: 'organize-pages',
  shared: ['pdf-lib'],
  run: async () => {
    const { ctx } = recordingContext();
    return organizePages.run(inputOf([document_(await numberedPdf(3))]), { order: [2, 1, 0] }, ctx);
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return organizePages.run(
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { order: [0] },
      ctx,
    );
  },
});
