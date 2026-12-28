/**
 * Add watermark — FR-109.
 *
 * Two watermarks, two paths, and the suite is mostly about keeping them honest against each
 * other: a text watermark is read back out of the content stream, and an image one is counted
 * by the image objects the output holds. A tool that drew nothing would pass every assertion
 * about page counts and progress reports, so neither is taken on trust.
 *
 * The third theme is the second input document. This is the one tool in the batch that takes
 * two, because `PlainOptions` rejects a `Uint8Array` and an image therefore cannot travel in
 * options — so the sorting of "which of these files is the PDF" is logic with its own failure
 * modes, and they are tested here rather than left to the interface.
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
  onePixelJpg,
  onePixelPng,
  pageWidthsOf,
  pdfWithPageSizes,
  truncatedPdf,
  truncatedPng,
} from '../pdf-lib/fixtures.js';
import { pageTextsOf } from '../testing/content.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { NO_TILING } from '../overlay/tiling.js';
import {
  addWatermark,
  type AddWatermarkOptions,
  type WatermarkContent,
} from './add-watermark.js';

/** Across the middle at 45 degrees and faded, which is what a watermark looks like. */
const DIAGONAL: OverlayPlacement = Object.freeze({
  anchor: 'middle-centre',
  offsetXPt: 0,
  offsetYPt: 0,
  opacity: 0.2,
  rotationDegrees: 45,
  scale: 1,
});

const TEXT: WatermarkContent = Object.freeze({
  kind: 'text',
  text: 'DRAFT',
  fontSizePt: 48,
});

const IMAGE: WatermarkContent = Object.freeze({ kind: 'image' });

const BASE: AddWatermarkOptions = Object.freeze({
  pages: 'all',
  placement: DIAGONAL,
  content: TEXT,
  tiling: NO_TILING,
});

/** The image document, which is the second input FR-109 needs. */
const pngDocument = () => document_(onePixelPng(), 'logo.png', 'png');
const jpgDocument = () => document_(onePixelJpg(), 'logo.jpg', 'jpg');

/** Run a text watermark, and read back what was drawn on each page. */
async function marking(
  bytes: Uint8Array,
  options: Partial<AddWatermarkOptions> = {},
): Promise<string[][]> {
  const { ctx } = recordingContext();
  const output = await addWatermark.run(
    inputOf([document_(bytes)]),
    { ...BASE, ...options },
    ctx,
  );
  const first = output.documents[0];
  expect(first).toBeDefined();
  if (first === undefined) return [];
  return pageTextsOf(first.bytes);
}

/** Run an image watermark and return the output bytes. */
async function markingWithImage(
  bytes: Uint8Array,
  image = pngDocument(),
  options: Partial<AddWatermarkOptions> = {},
): Promise<Uint8Array> {
  const { ctx } = recordingContext();
  const output = await addWatermark.run(
    inputOf([document_(bytes), image]),
    { ...BASE, content: IMAGE, ...options },
    ctx,
  );
  const first = output.documents[0];
  expect(first).toBeDefined();
  return first?.bytes ?? new Uint8Array(0);
}

/**
 * How many pages carry an image reference.
 *
 * The image equivalent of reading the text back: an image watermark leaves an `/XObject`
 * entry in the page's resources, and a tool that embedded the image and never drew it would
 * produce a document with the image in it and nothing on any page.
 */
async function pagesWithImages(bytes: Uint8Array): Promise<number> {
  const { PDFDict, PDFDocument, PDFName } = await import('pdf-lib');
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  return document.getPages().filter((page) => {
    const resources = page.node.Resources();
    // The expected type has to be named: `lookupMaybe` takes it as an argument and pdf-lib
    // throws `Expected instance of , but got instance of PDFDict` without one, which is what
    // the first version of this helper did.
    const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    return xobjects !== undefined && xobjects.keys().length > 0;
  }).length;
}

/**
 * How many image objects the document holds.
 *
 * Matched on `/Subtype /Image` in a stream's dictionary rather than on the word appearing
 * anywhere in the object, which was the first version and counted a hundred and two things in
 * a hundred-page document: every page's resources mention the image, and mentioning is not
 * holding.
 */
async function embeddedImageCount(bytes: Uint8Array): Promise<number> {
  const { PDFDocument, PDFName, PDFRawStream } = await import('pdf-lib');
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  let count = 0;
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    if (object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) count += 1;
  }
  return count;
}

async function refusal(
  documents: readonly ReturnType<typeof document_>[],
  options: Partial<AddWatermarkOptions> = {},
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(addWatermark, inputOf(documents), { ...BASE, ...options }, signal);
}

describe('a text watermark', () => {
  it('marks every page', async () => {
    await expect(marking(await numberedPdf(3))).resolves.toEqual([
      ['DRAFT'],
      ['DRAFT'],
      ['DRAFT'],
    ]);
  });

  it('marks only the pages that were chosen', async () => {
    await expect(marking(await numberedPdf(4), { pages: [1, 2] })).resolves.toEqual([
      [],
      ['DRAFT'],
      ['DRAFT'],
      [],
    ]);
  });

  it('draws the words the caller gave, not words of its own', async () => {
    await expect(
      marking(await numberedPdf(1), { content: { ...TEXT, text: 'Confidential' } }),
    ).resolves.toEqual([['Confidential']]);
  });

  it('marks a page at any anchor, rotation and opacity', async () => {
    for (const anchor of ['top-left', 'middle-centre', 'bottom-right'] as const) {
      await expect(
        marking(await numberedPdf(1), {
          placement: { ...DIAGONAL, anchor, rotationDegrees: -30, opacity: 0.05 },
        }),
      ).resolves.toEqual([['DRAFT']]);
    }
  });
});

describe('an image watermark', () => {
  it('marks every page from a PNG', async () => {
    const bytes = await markingWithImage(await numberedPdf(3));
    await expect(pagesWithImages(bytes)).resolves.toBe(3);
  });

  it('marks every page from a JPEG', async () => {
    // Worth asserting separately: the two formats are decoded by different code paths in the
    // engine and chosen between by the format content inspection established, so a tool that
    // embedded everything as a PNG would work perfectly on half its inputs.
    const bytes = await markingWithImage(await numberedPdf(2), jpgDocument());
    await expect(pagesWithImages(bytes)).resolves.toBe(2);
  });

  it('marks only the pages that were chosen', async () => {
    const bytes = await markingWithImage(await numberedPdf(4), pngDocument(), {
      pages: [0, 2],
    });
    await expect(pagesWithImages(bytes)).resolves.toBe(2);
  });

  it('draws no text when the watermark is an image', async () => {
    // The two paths must not both run. A tool that fell through to the text branch would
    // stamp an empty string on every page.
    const bytes = await markingWithImage(await numberedPdf(2));
    await expect(pageTextsOf(bytes)).resolves.toEqual([[], []]);
  });

  it('takes the image whichever order the documents arrive in', async () => {
    // Sorted by format, never by position: a caller has no reason to know which order we want
    // them in, and a drop of two files has no order at all.
    const { ctx } = recordingContext();
    const output = await addWatermark.run(
      inputOf([pngDocument(), document_(await numberedPdf(2))]),
      { ...BASE, content: IMAGE },
      ctx,
    );
    const first = output.documents[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    await expect(pagesWithImages(first.bytes)).resolves.toBe(2);
    // And the output is named after the document, not after the image.
    expect(first.suggestedName).toBe('input-watermarked.pdf');
  });
});

describe('tiling', () => {
  it('draws one watermark per tile', async () => {
    const texts = await marking(await numberedPdf(1), {
      tiling: { enabled: true, columns: 3, rows: 4 },
    });
    expect(texts[0]).toHaveLength(12);
    expect(new Set(texts[0])).toEqual(new Set(['DRAFT']));
  });

  it('draws one watermark when tiling is off', async () => {
    const texts = await marking(await numberedPdf(1), { tiling: NO_TILING });
    expect(texts[0]).toHaveLength(1);
  });

  it('tiles an image watermark too', async () => {
    const bytes = await markingWithImage(await numberedPdf(1), pngDocument(), {
      tiling: { enabled: true, columns: 2, rows: 2 },
    });
    await expect(pagesWithImages(bytes)).resolves.toBe(1);
  });

  it('tiles every chosen page and no others', async () => {
    const texts = await marking(await numberedPdf(3), {
      pages: [1],
      tiling: { enabled: true, columns: 2, rows: 2 },
    });
    expect(texts).toEqual([[], ['DRAFT', 'DRAFT', 'DRAFT', 'DRAFT'], []]);
  });
});

describe('a document whose pages are different sizes', () => {
  it('marks every page, whatever its shape', async () => {
    await expect(
      marking(await pdfWithPageSizes([[400, 200], [200, 800], [1000, 1000]])),
    ).resolves.toEqual([['DRAFT'], ['DRAFT'], ['DRAFT']]);
  });

  it('sizes an image against each page rather than against the first', async () => {
    // `imageExtent` fits the image to the box it is given, and the box is the page's own, so a
    // landscape page and a portrait page each get a proportionally sized mark instead of one
    // sized to whichever page came first.
    const bytes = await markingWithImage(
      await pdfWithPageSizes([[400, 200], [200, 800]]),
    );
    await expect(pagesWithImages(bytes)).resolves.toBe(2);
    await expect(pageWidthsOf(bytes)).resolves.toEqual([400, 200]);
  });

  it('leaves the page sizes untouched', async () => {
    const { ctx } = recordingContext();
    const output = await addWatermark.run(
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

describe('a long document', () => {
  it('marks 500 pages and reports progress for each', async () => {
    const { ctx, progress } = recordingContext();
    const output = await addWatermark.run(
      inputOf([document_(await numberedPdf(500))]),
      BASE,
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;

    const texts = await pageTextsOf(produced.bytes);
    expect(texts).toHaveLength(500);
    expect(texts[0]).toEqual(['DRAFT']);
    expect(texts[499]).toEqual(['DRAFT']);

    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 500,
      total: 500,
    });
  }, 60_000);

  it('embeds the image once for the whole document, not once per page', async () => {
    // Embedded outside the page loop. Per page it would be a hundred copies of the same
    // object, which on a real logo is a file nobody can send (HW-02).
    //
    // Asserted as "the count does not grow with the document" rather than as a fixed number,
    // because the fixed number is not 1: pdf-lib writes a PNG's alpha channel as a second
    // image object, its soft mask, so a transparent logo is legitimately two. Comparing one
    // page against a hundred is the property that actually matters and does not depend on
    // what the engine does with alpha.
    const one = await markingWithImage(await numberedPdf(1));
    const many = await markingWithImage(await numberedPdf(100));
    const [embeddedInOne, embeddedInMany] = await Promise.all([
      embeddedImageCount(one),
      embeddedImageCount(many),
    ]);
    expect(embeddedInOne).toBeGreaterThan(0);
    expect(embeddedInMany).toBe(embeddedInOne);
    // And it is on every page, so "one copy" is not "drawn once".
    await expect(pagesWithImages(many)).resolves.toBe(100);
  }, 30_000);
});

describe('what it refuses', () => {
  it('refuses an empty selection', async () => {
    const error = await refusal([document_(await numberedPdf(3))], { pages: [] });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
  });

  it('refuses a page the document has not got', async () => {
    const error = await refusal([document_(await numberedPdf(3))], { pages: [3] });
    expect(error?.detail).toEqual({ expectation: 'page-selection' });
  });

  it('refuses an image watermark with no image', async () => {
    const error = await refusal([document_(await numberedPdf(3))], { content: IMAGE });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'file-selection' } });
  });

  it('refuses two PDFs', async () => {
    // The page selection would refer to two different documents, which is the reason every
    // page tool takes one.
    const error = await refusal([
      document_(await numberedPdf(3)),
      document_(await numberedPdf(3)),
    ]);
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses two images', async () => {
    const error = await refusal(
      [document_(await numberedPdf(3)), pngDocument(), jpgDocument()],
      { content: IMAGE },
    );
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses no document at all', async () => {
    const error = await refusal([pngDocument()], { content: IMAGE });
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a format it does not accept', async () => {
    const error = await refusal([
      document_(await numberedPdf(2)),
      document_(notAPdf(), 'notes.txt', 'txt'),
    ]);
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('refuses empty watermark text', async () => {
    const error = await refusal([document_(await numberedPdf(2))], {
      content: { ...TEXT, text: '' },
    });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'text-value' } });
  });

  it('refuses text the font cannot draw', async () => {
    const error = await refusal([document_(await numberedPdf(2))], {
      content: { ...TEXT, text: '\u0645\u0633\u0648\u062f\u0629' },
    });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'text-value' } });
  });

  it.each([
    ['an opacity above one', { opacity: 2 }],
    ['a rotation past a full turn', { rotationDegrees: 400 }],
    ['a scale of nothing', { scale: 0 }],
  ])('refuses %s', async (_name, patch) => {
    const error = await refusal([document_(await numberedPdf(2))], {
      placement: { ...DIAGONAL, ...patch },
    });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it.each([
    ['no columns', { enabled: true, columns: 0, rows: 2 }],
    ['a fractional count', { enabled: true, columns: 1.5, rows: 2 }],
    ['a grid large enough to make the file unopenable', { enabled: true, columns: 50, rows: 50 }],
  ])('refuses %s', async (_name, tiling) => {
    const error = await refusal([document_(await numberedPdf(2))], { tiling });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses a font size no page can use', async () => {
    const error = await refusal([document_(await numberedPdf(2))], {
      content: { ...TEXT, fontSizePt: 500 },
    });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('calls a damaged image damaged, not its own fault', async () => {
    // Intake established that this is a PNG by content inspection, so a decode failure means
    // the file is damaged rather than the wrong kind of file — the same conclusion
    // `classifyDocumentFailure` draws about a PDF that sniffed correctly and would not parse.
    const error = await refusal(
      [document_(await numberedPdf(2)), document_(truncatedPng(), 'logo.png', 'png')],
      { content: IMAGE },
    );
    expect(error?.kind).toBe('CorruptDocument');
  });

  it('asks for the password of an encrypted document', async () => {
    const error = await refusal([document_(await encryptedPdf())]);
    expect(error).toEqual({ kind: 'PasswordRequired', detail: {} });
  });

  it('calls a damaged document damaged', async () => {
    expect((await refusal([document_(await truncatedPdf())]))?.kind).toBe('CorruptDocument');
    expect((await refusal([document_(headerOnly())]))?.kind).toBe('CorruptDocument');
  });

  it('carries nothing from the document in a refusal', async () => {
    const error = await refusal([document_(await truncatedPdf())]);
    expect(JSON.stringify(error)).not.toContain('input.pdf');
    const imageError = await refusal(
      [document_(await numberedPdf(2)), document_(truncatedPng(), 'logo.png', 'png')],
      { content: IMAGE },
    );
    expect(JSON.stringify(imageError)).not.toContain('logo.png');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await refusal([document_(await numberedPdf(5))], {}, controller.signal);
    expect(error).toBeUndefined();
  });
});

describe('what it calls the result', () => {
  it('derives the name from the document', async () => {
    const { ctx } = recordingContext();
    const output = await addWatermark.run(
      inputOf([document_(await numberedPdf(2), 'contract.pdf')]),
      BASE,
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('contract-watermarked.pdf');
  });
});

describeToolInvariants({
  directory: 'add-watermark',
  shared: ['pdf-lib', 'overlay'],
  run: async () => {
    const { ctx } = recordingContext();
    return addWatermark.run(inputOf([document_(await numberedPdf(3))]), BASE, ctx);
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return addWatermark.run(
      inputOf([document_(notAPdf(), 'photo.gif', 'txt')]),
      BASE,
      ctx,
    );
  },
});
