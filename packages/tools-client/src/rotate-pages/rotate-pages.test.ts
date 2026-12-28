/**
 * Rotate PDF — FR-106.
 *
 * The case this suite is really about is the pre-rotated page. A scanner writes a landscape
 * page as a portrait page turned 90°, so a rotation tool meets them constantly, and an
 * absolute `setRotation` passes every test written against a document of un-rotated pages and
 * then turns the user's page the wrong way — they press turn-right and the page turns left.
 * `rotatedPdf` exists so that cannot pass.
 *
 * The second theme is that nothing else about the document changes. Rotation is the one tool
 * in Batch A that edits in place rather than rebuilding, and the claim that buys — the page
 * count, the page order and the page sizes are untouched — is asserted rather than assumed.
 *
 * The INV-1 and INV-6 blocks at the bottom are generated (D-13).
 */

import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { ToolError } from '@misterpdf/core';

import {
  encryptedPdf,
  headerOnly,
  notAPdf,
  numberedPdf,
  pageRotationsOf,
  pageWidthsOf,
  rotatedPdf,
  truncatedPdf,
} from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { rotatePages, type QuarterTurns, type RotatePagesOptions } from './rotate-pages.js';

/** Run, and read the resulting rotations back. */
async function rotating(
  bytes: Uint8Array,
  options: RotatePagesOptions,
): Promise<readonly number[]> {
  const { ctx } = recordingContext();
  const output = await rotatePages.run(inputOf([document_(bytes)]), options, ctx);
  const first = output.documents[0];
  expect(first).toBeDefined();
  if (first === undefined) return [];
  return pageRotationsOf(first.bytes);
}

async function refusal(
  bytes: Uint8Array,
  options: RotatePagesOptions,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(rotatePages, inputOf([document_(bytes)]), options, signal);
}

describe('turning the chosen pages', () => {
  it('turns one page and leaves the rest alone', async () => {
    await expect(rotating(await numberedPdf(3), { pages: [1], quarterTurns: 1 })).resolves.toEqual(
      [0, 90, 0],
    );
  });

  it('turns every chosen page and nothing else', async () => {
    await expect(
      rotating(await numberedPdf(4), { pages: [0, 3], quarterTurns: 1 }),
    ).resolves.toEqual([90, 0, 0, 90]);
  });

  it.each([
    [1, 90],
    [2, 180],
    [3, 270],
  ])('turns %i quarter(s) to %i degrees', async (turns, expected) => {
    await expect(
      rotating(await numberedPdf(1), { pages: [0], quarterTurns: turns as QuarterTurns }),
    ).resolves.toEqual([expected]);
  });

  it('ignores the order and the repeats in a selection', async () => {
    // A set, not a sequence: turning a page twice because it was named twice would be wrong.
    await expect(
      rotating(await numberedPdf(3), { pages: [2, 0, 2], quarterTurns: 1 }),
    ).resolves.toEqual([90, 0, 90]);
  });
});

describe('rotation is relative to what the page already had', () => {
  it('adds to an existing rotation rather than replacing it', async () => {
    // The scanned-page case. Absolute assignment would produce [90, 90] and the second page
    // would not have moved at all.
    await expect(
      rotating(await rotatedPdf([0, 90]), { pages: [0, 1], quarterTurns: 1 }),
    ).resolves.toEqual([90, 180]);
  });

  it('wraps past a full turn rather than exceeding it', async () => {
    // 270 + 90. The PDF specification wants a multiple of 90 within a turn, and some readers
    // refuse 360 rather than normalising it.
    await expect(rotating(await rotatedPdf([270]), { pages: [0], quarterTurns: 1 })).resolves.toEqual(
      [0],
    );
  });

  it('normalises a negative existing rotation, which a producer may legitimately write', async () => {
    // `-90 % 360` is `-90` in JavaScript, so the naive modulo leaves it negative and the
    // document opens sideways in exactly the readers the user is likely to have.
    await expect(rotating(await rotatedPdf([-90]), { pages: [0], quarterTurns: 1 })).resolves.toEqual(
      [0],
    );
  });

  it('comes full circle after four quarter turns', async () => {
    const once = await rotatedPdf([0]);
    const { ctx } = recordingContext();
    let bytes = once;
    for (let turn = 0; turn < 4; turn += 1) {
      const output = await rotatePages.run(
        inputOf([document_(bytes)]),
        { pages: [0], quarterTurns: 1 },
        ctx,
      );
      const produced = output.documents[0];
      expect(produced).toBeDefined();
      if (produced === undefined) return;
      bytes = produced.bytes;
    }
    await expect(pageRotationsOf(bytes)).resolves.toEqual([0]);
  });
});

describe('every page', () => {
  it('turns all of them when asked for all', async () => {
    await expect(rotating(await numberedPdf(4), { pages: 'all', quarterTurns: 2 })).resolves.toEqual(
      [180, 180, 180, 180],
    );
  });

  it('adds to each page\u2019s own existing rotation', async () => {
    await expect(
      rotating(await rotatedPdf([0, 90, 180, 270]), { pages: 'all', quarterTurns: 1 }),
    ).resolves.toEqual([90, 180, 270, 0]);
  });

  it('needs no page list from the caller, which is the point of it', async () => {
    // FR-601: a caller turning a 4,000-page scan the right way up says so in one word rather
    // than enumerating four thousand indices.
    const { ctx, progress } = recordingContext();
    await rotatePages.run(
      inputOf([document_(await numberedPdf(40))]),
      { pages: 'all', quarterTurns: 1 },
      ctx,
    );
    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 40,
      total: 40,
    });
  });
});

describe('what it leaves alone', () => {
  it('keeps the page count, the order and the sizes', async () => {
    const { ctx } = recordingContext();
    const output = await rotatePages.run(
      inputOf([document_(await numberedPdf(5))]),
      { pages: [2], quarterTurns: 1 },
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;
    // The whole claim behind editing in place rather than rebuilding: nothing structural moved.
    await expect(pageWidthsOf(produced.bytes)).resolves.toEqual([100, 101, 102, 103, 104]);
  });
});

describe('what it refuses', () => {
  it('refuses an empty selection', async () => {
    const error = await refusal(await numberedPdf(3), { pages: [], quarterTurns: 1 });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
  });

  it('refuses a page the document has not got', async () => {
    const error = await refusal(await numberedPdf(3), { pages: [3], quarterTurns: 1 });
    expect(error?.detail).toEqual({ expectation: 'page-selection' });
  });

  it('refuses more than one document', async () => {
    const error = await refusalOf(
      rotatePages,
      inputOf([document_(await numberedPdf(3)), document_(await numberedPdf(3))]),
      { pages: 'all', quarterTurns: 1 },
    );
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      rotatePages,
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { pages: 'all', quarterTurns: 1 },
    );
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('asks for the password of an encrypted document', async () => {
    const error = await refusal(await encryptedPdf(), { pages: 'all', quarterTurns: 1 });
    expect(error).toEqual({ kind: 'PasswordRequired', detail: {} });
  });

  it('calls a damaged document damaged', async () => {
    expect((await refusal(await truncatedPdf(), { pages: 'all', quarterTurns: 1 }))?.kind).toBe(
      'CorruptDocument',
    );
    expect((await refusal(headerOnly(), { pages: 'all', quarterTurns: 1 }))?.kind).toBe(
      'CorruptDocument',
    );
  });

  it('carries nothing from the document in a refusal', async () => {
    const error = await refusal(await truncatedPdf(), { pages: 'all', quarterTurns: 1 });
    expect(JSON.stringify(error)).not.toContain('input.pdf');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await refusal(
      await numberedPdf(5),
      { pages: 'all', quarterTurns: 1 },
      controller.signal,
    );
    expect(error).toBeUndefined();
  });
});

describe('what it calls the result', () => {
  it('derives the name from the input', async () => {
    const { ctx } = recordingContext();
    const output = await rotatePages.run(
      inputOf([document_(await numberedPdf(2), 'scan-001.pdf')]),
      { pages: 'all', quarterTurns: 1 },
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('scan-001-rotated.pdf');
  });
});

describe('what the document says about itself', () => {
  /**
   * The other half of the stamping claim, asserted once rather than per tool.
   *
   * `testing/invariants.ts` generates "this tool writes no pdf-lib stamp" for every tool, which
   * on its own is also satisfied by a tool that deleted the metadata instead. The complete claim
   * is that a tool changes what it was asked to change and nothing else, so this asserts the
   * preservation directly: a document that arrives with a title, an author, a producer and a
   * modification date leaves with all four, unchanged.
   *
   * Rotate is where it lives because it is the tool that edits the document in place rather than
   * rebuilding it — the path on which preservation is a property of the load and the save, which
   * is what was broken. The tools that rebuild cannot preserve metadata they never copied, and
   * whether they should is a product question `pdf-lib/document.ts` names and leaves open.
   */
  it('keeps the metadata it was given', async () => {
    const original = await PDFDocument.create({ updateMetadata: false });
    original.addPage([200, 200]);
    original.setTitle('the original title');
    original.setAuthor('the original author');
    original.setProducer('another program');
    original.setModificationDate(new Date('2001-02-03T04:05:06Z'));

    const { ctx } = recordingContext();
    const output = await rotatePages.run(
      inputOf([document_(await original.save())]),
      { pages: 'all', quarterTurns: 1 },
      ctx,
    );

    const bytes = output.documents[0]?.bytes;
    if (bytes === undefined) expect.unreachable('the tool produced no document');

    const after = await PDFDocument.load(bytes, {
      throwOnInvalidObject: true,
      updateMetadata: false,
    });

    expect(after.getTitle()).toBe('the original title');
    expect(after.getAuthor()).toBe('the original author');
    expect(after.getProducer()).toBe('another program');
    expect(after.getModificationDate()?.toISOString()).toBe('2001-02-03T04:05:06.000Z');
  });
});

describeToolInvariants({
  directory: 'rotate-pages',
  shared: ['pdf-lib'],
  run: async () => {
    const { ctx } = recordingContext();
    return rotatePages.run(
      inputOf([document_(await numberedPdf(3))]),
      { pages: 'all', quarterTurns: 1 },
      ctx,
    );
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return rotatePages.run(
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { pages: 'all', quarterTurns: 1 },
      ctx,
    );
  },
});
