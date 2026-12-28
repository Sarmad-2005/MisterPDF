/**
 * Add header and footer — FR-110.
 *
 * The assertions are made against what is actually on the page: `pageTextsOf` reads the text
 * back out of each page's content stream, so a tool that drew nothing would fail here while
 * passing every test about page counts, sizes and progress reports.
 *
 * Two themes beyond the stamping itself. **Two bands at once** — a page with a header and a
 * footer carries two strings, a page with one carries one, and an unchosen page carries none,
 * which is the only way to tell "drew both" from "drew the second one twice". And **the date
 * is an option** — this tool has no clock, so what `{date}` expands to is whatever the caller
 * passed, and the test for that is a caller passing a date in a format no library would have
 * produced on its own.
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
import {
  addHeaderFooter,
  type AddHeaderFooterOptions,
  type HeaderFooterBand,
} from './add-header-footer.js';

/** Half an inch down from the top of the page, centred. */
const TOP: OverlayPlacement = Object.freeze({
  anchor: 'top-centre',
  offsetXPt: 0,
  offsetYPt: -36,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

/** Half an inch up from the foot of the page, centred. */
const BOTTOM: OverlayPlacement = Object.freeze({ ...TOP, anchor: 'bottom-centre', offsetYPt: 36 });

function band(template: string, placement: OverlayPlacement = BOTTOM): HeaderFooterBand {
  return { template, placement, fontSizePt: 10 };
}

/** The options a test varies one field of: a footer alone, which is the common case. */
const BASE: AddHeaderFooterOptions = Object.freeze({
  pages: 'all',
  bands: Object.freeze([band('{n}')]),
  startAt: 1,
  date: '',
});

/** Run, and read back what was drawn on each page. */
async function stamping(
  bytes: Uint8Array,
  options: Partial<AddHeaderFooterOptions> = {},
): Promise<string[][]> {
  const { ctx } = recordingContext();
  const output = await addHeaderFooter.run(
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
  options: Partial<AddHeaderFooterOptions> = {},
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(addHeaderFooter, inputOf([document_(bytes)]), { ...BASE, ...options }, signal);
}

describe('stamping one band', () => {
  it('puts a footer on every page', async () => {
    await expect(stamping(await numberedPdf(3))).resolves.toEqual([['1'], ['2'], ['3']]);
  });

  it('puts a header on every page', async () => {
    await expect(
      stamping(await numberedPdf(2), { bands: [band('Report', TOP)] }),
    ).resolves.toEqual([['Report'], ['Report']]);
  });

  it('stamps only the pages that were chosen', async () => {
    // An unstamped page has no text on it at all, which is the assertion nothing but reading
    // the content stream can make: a tool that stamped everything looks identical by any
    // other measure.
    await expect(stamping(await numberedPdf(4), { pages: [1, 2] })).resolves.toEqual([
      [],
      ['1'],
      ['2'],
      [],
    ]);
  });
});

describe('stamping a header and a footer together', () => {
  it('draws both, in the order they were given', async () => {
    await expect(
      stamping(await numberedPdf(2), { bands: [band('Top', TOP), band('Bottom', BOTTOM)] }),
    ).resolves.toEqual([
      ['Top', 'Bottom'],
      ['Top', 'Bottom'],
    ]);
  });

  it('gives each band its own template, so they say different things', async () => {
    // The case that distinguishes "drew both" from "drew one of them twice", which a pair of
    // identical bands could not.
    await expect(
      stamping(await numberedPdf(2), {
        bands: [band('Draft', TOP), band('{n}/{total}', BOTTOM)],
      }),
    ).resolves.toEqual([
      ['Draft', '1/2'],
      ['Draft', '2/2'],
    ]);
  });

  it('gives each band its own size', async () => {
    const texts = await stamping(await numberedPdf(1), {
      bands: [
        { template: 'Big', placement: TOP, fontSizePt: 24 },
        { template: 'Small', placement: BOTTOM, fontSizePt: 5 },
      ],
    });
    expect(texts).toEqual([['Big', 'Small']]);
  });

  it('stamps both only on the chosen pages', async () => {
    await expect(
      stamping(await numberedPdf(3), {
        pages: [1],
        bands: [band('Top', TOP), band('Bottom', BOTTOM)],
      }),
    ).resolves.toEqual([[], ['Top', 'Bottom'], []]);
  });
});

describe('the tokens', () => {
  it('substitutes the number and the highest number in the run', async () => {
    await expect(
      stamping(await numberedPdf(3), { bands: [band('Page {n} of {total}')] }),
    ).resolves.toEqual([['Page 1 of 3'], ['Page 2 of 3'], ['Page 3 of 3']]);
  });

  it('counts the pages it stamps, not their place in the document', async () => {
    // The cover-and-contents case, shared with FR-108 and decided in `overlay/numbering.ts`.
    await expect(
      stamping(await numberedPdf(5), { pages: [2, 3, 4], bands: [band('{n}')] }),
    ).resolves.toEqual([[], [], ['1'], ['2'], ['3']]);
  });

  it('begins where the starting value says', async () => {
    await expect(stamping(await numberedPdf(2), { startAt: 7 })).resolves.toEqual([['7'], ['8']]);
  });

  it('distinguishes the run from the document\u2019s own length', async () => {
    await expect(
      stamping(await numberedPdf(5), { pages: [0, 1, 2], bands: [band('{total}/{pages}')] }),
    ).resolves.toEqual([['3/5'], ['3/5'], ['3/5'], [], []]);
  });

  it('expands the date the caller passed, in the caller\u2019s own format', async () => {
    // No clock in this tool, which is the point: `ToolContext` is a progress callback and an
    // abort signal, so the date is whatever was handed in. A format no date library would
    // have produced by default is the assertion that nothing here reformatted it.
    await expect(
      stamping(await numberedPdf(2), { bands: [band('{date}')], date: '3 Rabi II 1447' }),
    ).resolves.toEqual([['3 Rabi II 1447'], ['3 Rabi II 1447']]);
  });

  it('puts the same date on every page', async () => {
    // One date for the run rather than one per page: it is the date the document was stamped,
    // not a property of a page.
    const texts = await stamping(await numberedPdf(3), {
      bands: [band('{n} \u2014 {date}')],
      date: '2026-12-28',
    });
    expect(texts).toEqual([['1 — 2026-12-28'], ['2 — 2026-12-28'], ['3 — 2026-12-28']]);
  });

  it('expands an unset date to nothing rather than to the word', async () => {
    await expect(
      stamping(await numberedPdf(1), { bands: [band('x{date}y')] }),
    ).resolves.toEqual([['xy']]);
  });

  it('draws words the caller supplied, in whatever language they are in', async () => {
    // UI-11 where it actually bites: these words end up inside the user's document, so the
    // tool must never write them. Kept short because the prose-literal lint rule applies to
    // this package's tests too — see the same note in FR-108's suite.
    await expect(
      stamping(await numberedPdf(2), { bands: [band('Seite {n}/{total}')] }),
    ).resolves.toEqual([['Seite 1/2'], ['Seite 2/2']]);
  });

  it('draws a template with no tokens as it stands', async () => {
    await expect(
      stamping(await numberedPdf(2), { bands: [band('Confidential')] }),
    ).resolves.toEqual([['Confidential'], ['Confidential']]);
  });

  it('leaves a token nobody provides exactly as typed', async () => {
    // `expandTokens` is deliberately literal about this: removing it would eat a brace
    // somebody wanted and refusing would make `{` unusable in a footer.
    await expect(stamping(await numberedPdf(1), { bands: [band('{x}')] })).resolves.toEqual([
      ['{x}'],
    ]);
  });
});

describe('where the bands go', () => {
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
      stamping(await numberedPdf(1), { bands: [band('x', { ...BOTTOM, anchor })] }),
    ).resolves.toEqual([['x']]);
  });

  it('stamps a rotated band', async () => {
    await expect(
      stamping(await numberedPdf(1), { bands: [band('x', { ...BOTTOM, rotationDegrees: 90 })] }),
    ).resolves.toEqual([['x']]);
  });

  it('stamps a band at reduced opacity', async () => {
    await expect(
      stamping(await numberedPdf(1), { bands: [band('x', { ...BOTTOM, opacity: 0.4 })] }),
    ).resolves.toEqual([['x']]);
  });
});

describe('a document whose pages are different sizes', () => {
  it('stamps every page, whatever its shape', async () => {
    // Each page is anchored against its own box, so a landscape page gets its footer centred
    // on its own foot rather than where the first page's width implied.
    await expect(
      stamping(await pdfWithPageSizes([[400, 200], [200, 800], [1000, 1000]]), {
        bands: [band('Top', TOP), band('{n}', BOTTOM)],
      }),
    ).resolves.toEqual([
      ['Top', '1'],
      ['Top', '2'],
      ['Top', '3'],
    ]);
  });

  it('leaves the page sizes untouched', async () => {
    const { ctx } = recordingContext();
    const output = await addHeaderFooter.run(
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
    const output = await addHeaderFooter.run(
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
  it('stamps 500 pages with both bands and reports progress for each', async () => {
    const { ctx, progress } = recordingContext();
    const output = await addHeaderFooter.run(
      inputOf([document_(await numberedPdf(500))]),
      { ...BASE, bands: [band('Draft', TOP), band('{n} of {total}', BOTTOM)] },
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;

    const texts = await pageTextsOf(produced.bytes);
    expect(texts).toHaveLength(500);
    expect(texts[0]).toEqual(['Draft', '1 of 500']);
    expect(texts[499]).toEqual(['Draft', '500 of 500']);

    // Progress counts pages rather than bands: a person watching wants to know how far
    // through their document it is, not how many draw calls have been made.
    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 500,
      total: 500,
    });
  }, 60_000);
});

describe('what it refuses', () => {
  it('refuses a run with no bands, which would rewrite the file and change nothing', async () => {
    const error = await refusal(await numberedPdf(3), { bands: [] });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'numeric-value' } });
  });

  it('refuses more bands than a header and a footer', async () => {
    const error = await refusal(await numberedPdf(3), {
      bands: [band('a', TOP), band('b', BOTTOM), band('c', TOP)],
    });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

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
    const error = await refusal(await numberedPdf(3), {
      bands: [band('x', { ...BOTTOM, ...patch })],
    });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'numeric-value' } });
  });

  it('refuses a bad placement on the second band as readily as the first', async () => {
    const error = await refusal(await numberedPdf(3), {
      bands: [band('Top', TOP), band('Bottom', { ...BOTTOM, opacity: 9 })],
    });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses an anchor that is not one of the nine', async () => {
    const error = await refusal(await numberedPdf(3), {
      // Only FR-601's callers can produce this; the grid cannot.
      bands: [band('x', { ...BOTTOM, anchor: 'middle' as OverlayPlacement['anchor'] })],
    });
    expect(error?.detail).toEqual({ expectation: 'position' });
  });

  it.each([
    ['a size of nothing', 0],
    ['a size too small to read', 1],
    ['a size larger than a page', 500],
  ])('refuses %s', async (_name, fontSizePt) => {
    const error = await refusal(await numberedPdf(3), {
      bands: [{ template: 'x', placement: BOTTOM, fontSizePt }],
    });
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
    const error = await refusal(await numberedPdf(3), {
      bands: [band('\u0635\u0641\u062d\u0647 {n}')],
    });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'text-value' } });
  });

  it('refuses a date the font cannot draw, even when no band asks for it', async () => {
    // Checked whichever template is in use: refusing text the user typed is the right answer
    // whether or not this particular run happens to draw it.
    const error = await refusal(await numberedPdf(3), { date: '\u0661\u0664\u0664\u0667' });
    expect(error?.detail).toEqual({ expectation: 'text-value' });
  });

  it('refuses a bad band before it opens the document', async () => {
    const error = await refusal(await truncatedPdf(), { bands: [] });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses more than one document', async () => {
    const error = await refusalOf(
      addHeaderFooter,
      inputOf([document_(await numberedPdf(3)), document_(await numberedPdf(3))]),
      BASE,
    );
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      addHeaderFooter,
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
    const output = await addHeaderFooter.run(
      inputOf([document_(await numberedPdf(2), 'report.pdf')]),
      BASE,
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('report-header-footer.pdf');
  });
});

describeToolInvariants({
  directory: 'add-header-footer',
  shared: ['pdf-lib', 'overlay'],
  run: async () => {
    const { ctx } = recordingContext();
    return addHeaderFooter.run(inputOf([document_(await numberedPdf(3))]), BASE, ctx);
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return addHeaderFooter.run(
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      BASE,
      ctx,
    );
  },
});
