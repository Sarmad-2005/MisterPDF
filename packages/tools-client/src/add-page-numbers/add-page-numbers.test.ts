/**
 * Add page numbers — FR-108.
 *
 * The case this suite is really about is what actually ended up on the page. A stamping tool
 * that drew nothing would pass every test about page counts, page sizes and progress reports
 * — so `pageTextsOf` reads the text back out of each page's content stream, per page, and
 * every assertion about numbering is made against that.
 *
 * The second theme is `startAt`. Numbering counts the pages it stamps rather than their
 * positions in the document, which is the whole point of having a starting value: a document
 * whose first two pages are a cover and a contents page is numbered from 1 at the third.
 *
 * The INV-1 and INV-6 blocks at the bottom are generated (D-13).
 */

import { describe, expect, it } from 'vitest';
import type { OverlayPlacement, ToolError } from '@misterpdf/core';

import {
  encryptedPdf,
  headerOnly,
  notAPdf,
  numberedPdf,
  pageWidthsOf,
  pdfWithPageSizes,
  truncatedPdf,
} from '../pdf-lib/fixtures.js';
import { pageTextsOf } from '../testing/content.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { addPageNumbers, type AddPageNumbersOptions } from './add-page-numbers.js';

/** Half an inch up from the foot of the page, centred, which is where a page number goes. */
const FOOTER: OverlayPlacement = Object.freeze({
  anchor: 'bottom-centre',
  offsetXPt: 0,
  offsetYPt: 36,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

/** The options a test varies one field of. */
const BASE: AddPageNumbersOptions = Object.freeze({
  pages: 'all',
  placement: FOOTER,
  startAt: 1,
  template: '{n}',
  fontSizePt: 10,
});

/** Run, and read back what was drawn on each page. */
async function stamping(
  bytes: Uint8Array,
  options: Partial<AddPageNumbersOptions> = {},
): Promise<string[][]> {
  const { ctx } = recordingContext();
  const output = await addPageNumbers.run(
    inputOf([document_(bytes)]),
    { ...BASE, ...options },
    ctx,
  );
  const first = output.documents[0];
  expect(first).toBeDefined();
  if (first === undefined) return [];
  return pageTextsOf(first.bytes);
}

async function refusal(
  bytes: Uint8Array,
  options: Partial<AddPageNumbersOptions> = {},
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(addPageNumbers, inputOf([document_(bytes)]), { ...BASE, ...options }, signal);
}

describe('numbering the pages', () => {
  it('puts a number on every page', async () => {
    await expect(stamping(await numberedPdf(3))).resolves.toEqual([['1'], ['2'], ['3']]);
  });

  it('numbers only the pages that were chosen', async () => {
    // The assertion nothing but reading the content stream can make: an unstamped page has no
    // text on it at all, and a tool that stamped everything would look identical by any other
    // measure.
    await expect(stamping(await numberedPdf(4), { pages: [1, 2] })).resolves.toEqual([
      [],
      ['1'],
      ['2'],
      [],
    ]);
  });

  it('counts the pages it stamps, not their place in the document', async () => {
    // The cover-and-contents case, which is what a starting value is for. Numbering by
    // position would make `startAt` meaningless.
    await expect(stamping(await numberedPdf(5), { pages: [2, 3, 4] })).resolves.toEqual([
      [],
      [],
      ['1'],
      ['2'],
      ['3'],
    ]);
  });

  it('ignores the order and the repeats in a selection', async () => {
    await expect(stamping(await numberedPdf(3), { pages: [2, 0, 2] })).resolves.toEqual([
      ['1'],
      [],
      ['2'],
    ]);
  });
});

describe('the starting value', () => {
  it('begins where it is told', async () => {
    await expect(stamping(await numberedPdf(3), { startAt: 7 })).resolves.toEqual([
      ['7'],
      ['8'],
      ['9'],
    ]);
  });

  it('accepts zero and negative values, which a separately numbered front matter needs', async () => {
    await expect(stamping(await numberedPdf(3), { startAt: -1 })).resolves.toEqual([
      ['-1'],
      ['0'],
      ['1'],
    ]);
  });
});

describe('the template', () => {
  it('substitutes the number and the highest number in the run', async () => {
    await expect(
      stamping(await numberedPdf(3), { template: 'Page {n} of {total}' }),
    ).resolves.toEqual([['Page 1 of 3'], ['Page 2 of 3'], ['Page 3 of 3']]);
  });

  it('carries the starting value into the total, so the last page reads correctly', async () => {
    // `{total}` is `startAt + count - 1`. Starting at 5 over three pages ends at 7, and the
    // last page saying "7 of 7" is the property that makes the pair consistent.
    await expect(
      stamping(await numberedPdf(3), { startAt: 5, template: '{n} of {total}' }),
    ).resolves.toEqual([['5 of 7'], ['6 of 7'], ['7 of 7']]);
  });

  it('distinguishes the run from the document\u2019s own length', async () => {
    // `{total}` follows the stamped pages and `{pages}` is the document. Stamping three of
    // five pages, they are 3 and 5, which is the whole reason there are two tokens.
    await expect(
      stamping(await numberedPdf(5), { pages: [0, 1, 2], template: '{total}/{pages}' }),
    ).resolves.toEqual([['3/5'], ['3/5'], ['3/5'], [], []]);
  });

  it('draws words the caller supplied, in whatever language they are in', async () => {
    // UI-11, where it actually bites: these words end up inside the user's document, so the
    // tool must never write them. A German caller gets German.
    //
    // The template is kept under twenty characters on purpose. The prose-literal rule applies
    // to this package's tests as well as its modules — `eslint.config.mjs` restates the rule
    // set for `packages/tools-client` and does not re-exempt test files — and a longer German
    // sentence here would trip a tripwire that is right about every other file in the package.
    await expect(
      stamping(await numberedPdf(2), { template: 'Seite {n}/{total}' }),
    ).resolves.toEqual([['Seite 1/2'], ['Seite 2/2']]);
  });

  it('draws a template with no tokens as it stands', async () => {
    await expect(stamping(await numberedPdf(2), { template: 'Draft' })).resolves.toEqual([
      ['Draft'],
      ['Draft'],
    ]);
  });
});

describe('where the number goes', () => {
  it.each([
    'top-left',
    'top-centre',
    'top-right',
    'middle-centre',
    'bottom-left',
    'bottom-right',
  ] as const)('stamps at %s', async (anchor) => {
    // The position itself is `anchoredOrigin`'s and is tested there against numbers. What is
    // asserted here is that every anchor produces a stamp rather than silently drawing
    // nothing, which is what an unhandled anchor would look like.
    await expect(
      stamping(await numberedPdf(1), { placement: { ...FOOTER, anchor } }),
    ).resolves.toEqual([['1']]);
  });

  it('stamps a rotated number', async () => {
    await expect(
      stamping(await numberedPdf(1), { placement: { ...FOOTER, rotationDegrees: 45 } }),
    ).resolves.toEqual([['1']]);
  });

  it('stamps a number at reduced opacity', async () => {
    await expect(
      stamping(await numberedPdf(1), { placement: { ...FOOTER, opacity: 0.3 } }),
    ).resolves.toEqual([['1']]);
  });
});

describe('a document whose pages are different sizes', () => {
  it('numbers every page, whatever its shape', async () => {
    // Each page is anchored against its own box, so a landscape page gets its number centred
    // on its own foot rather than at the position the first page's width implied.
    await expect(
      stamping(await pdfWithPageSizes([[400, 200], [200, 800], [1000, 1000]])),
    ).resolves.toEqual([['1'], ['2'], ['3']]);
  });

  it('leaves the page sizes untouched', async () => {
    const { ctx } = recordingContext();
    const output = await addPageNumbers.run(
      inputOf([document_(await pdfWithPageSizes([[400, 200], [200, 800]]))]),
      BASE,
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;
    await expect(pageWidthsOf(produced.bytes)).resolves.toEqual([400, 200]);
  });
});

describe('what it leaves alone', () => {
  it('keeps the page count, the order and the sizes', async () => {
    const { ctx } = recordingContext();
    const output = await addPageNumbers.run(
      inputOf([document_(await numberedPdf(5))]),
      { ...BASE, pages: [2] },
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;
    await expect(pageWidthsOf(produced.bytes)).resolves.toEqual([100, 101, 102, 103, 104]);
  });
});

describe('a long document', () => {
  it('numbers 500 pages and reports progress for each', async () => {
    const { ctx, progress } = recordingContext();
    const output = await addPageNumbers.run(
      inputOf([document_(await numberedPdf(500))]),
      { ...BASE, template: '{n} of {total}' },
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;

    const texts = await pageTextsOf(produced.bytes);
    expect(texts).toHaveLength(500);
    expect(texts[0]).toEqual(['1 of 500']);
    expect(texts[499]).toEqual(['500 of 500']);

    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 500,
      total: 500,
    });
  }, 60_000);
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

  it.each([
    ['an opacity above one', { opacity: 2 }],
    ['a negative opacity', { opacity: -1 }],
    ['a rotation past a full turn', { rotationDegrees: 400 }],
    ['a scale of nothing', { scale: 0 }],
  ])('refuses %s', async (_name, patch) => {
    const error = await refusal(await numberedPdf(3), { placement: { ...FOOTER, ...patch } });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'numeric-value' } });
  });

  it('refuses an anchor that is not one of the nine', async () => {
    const error = await refusal(await numberedPdf(3), {
      // Only FR-601's callers can produce this; the grid cannot.
      placement: { ...FOOTER, anchor: 'middle' as OverlayPlacement['anchor'] },
    });
    expect(error?.detail).toEqual({ expectation: 'position' });
  });

  it.each([
    ['a size of nothing', 0],
    ['a size too small to read', 1],
    ['a size larger than a page', 500],
  ])('refuses %s', async (_name, fontSizePt) => {
    const error = await refusal(await numberedPdf(3), { fontSizePt });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses a starting value that is not a whole number', async () => {
    expect((await refusal(await numberedPdf(3), { startAt: 1.5 }))?.detail).toEqual({
      expectation: 'numeric-value',
    });
    expect((await refusal(await numberedPdf(3), { startAt: Number.NaN }))?.detail).toEqual({
      expectation: 'numeric-value',
    });
  });

  it('refuses text the font cannot draw, before it touches a page', async () => {
    // The honest limitation of a standard font: WinAnsi covers Latin and nothing else, so
    // Urdu cannot be stamped. Refusing is the right answer and refusing *early* is the
    // important part — a document half-stamped and then failed is worse than one untouched.
    const error = await refusal(await numberedPdf(3), { template: '\u0635\u0641\u062d\u0647 {n}' });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'text-value' } });
  });

  it('refuses a bad placement before it opens the document', async () => {
    const error = await refusal(await truncatedPdf(), {
      placement: { ...FOOTER, opacity: 5 },
    });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses more than one document', async () => {
    const error = await refusalOf(
      addPageNumbers,
      inputOf([document_(await numberedPdf(3)), document_(await numberedPdf(3))]),
      BASE,
    );
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      addPageNumbers,
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      BASE,
    );
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('asks for the password of an encrypted document', async () => {
    const error = await refusal(await encryptedPdf());
    expect(error).toEqual({ kind: 'PasswordRequired', detail: {} });
  });

  it('calls a damaged document damaged', async () => {
    expect((await refusal(await truncatedPdf()))?.kind).toBe('CorruptDocument');
    expect((await refusal(headerOnly()))?.kind).toBe('CorruptDocument');
  });

  it('carries nothing from the document in a refusal', async () => {
    const error = await refusal(await truncatedPdf());
    expect(JSON.stringify(error)).not.toContain('input.pdf');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await refusal(await numberedPdf(5), {}, controller.signal);
    expect(error).toBeUndefined();
  });
});

describe('what it calls the result', () => {
  it('derives the name from the input', async () => {
    const { ctx } = recordingContext();
    const output = await addPageNumbers.run(
      inputOf([document_(await numberedPdf(2), 'report.pdf')]),
      BASE,
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('report-numbered.pdf');
  });
});

describeToolInvariants({
  directory: 'add-page-numbers',
  shared: ['pdf-lib', 'overlay'],
  run: async () => {
    const { ctx } = recordingContext();
    return addPageNumbers.run(inputOf([document_(await numberedPdf(3))]), BASE, ctx);
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return addPageNumbers.run(
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      BASE,
      ctx,
    );
  },
});
