/**
 * Crop PDF — FR-107.
 *
 * The case this suite is really about is the document of mixed page sizes. A crop box in
 * absolute points, applied to a document holding an A4 page and an A3 drawing, crops the
 * drawing to a corner of itself — and a test written against a document whose pages are all
 * the same size would never notice. `pdfWithPageSizes` exists so that cannot pass.
 *
 * The second theme is that cropping composes and changes nothing else. The box is measured
 * against the page's own current box, so cropping twice narrows twice; and because this
 * edits in place rather than rebuilding, the page count, the order and the media boxes come
 * out exactly as they went in.
 *
 * The INV-1 and INV-6 blocks at the bottom are generated (D-13).
 */

import { describe, expect, it } from 'vitest';
import { WHOLE_PAGE, type FractionalBox, type ToolError } from '@misterpdf/core';

import {
  cropBoxesOf,
  encryptedPdf,
  headerOnly,
  mediaBoxesOf,
  notAPdf,
  numberedPdf,
  pageWidthsOf,
  pdfWithPageSizes,
  truncatedPdf,
} from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { cropPdf, type CropPdfOptions } from './crop-pdf.js';

/** The middle half of a page, each way, which is the box most of these are measured with. */
const MIDDLE_HALF: FractionalBox = Object.freeze({
  leftFraction: 0.25,
  bottomFraction: 0.25,
  widthFraction: 0.5,
  heightFraction: 0.5,
});

/** Run, and read the resulting crop boxes back as a reader would. */
async function cropping(
  bytes: Uint8Array,
  options: CropPdfOptions,
): Promise<readonly { x: number; y: number; width: number; height: number }[]> {
  const { ctx } = recordingContext();
  const output = await cropPdf.run(inputOf([document_(bytes)]), options, ctx);
  const first = output.documents[0];
  expect(first).toBeDefined();
  if (first === undefined) return [];
  return cropBoxesOf(first.bytes);
}

async function refusal(
  bytes: Uint8Array,
  options: CropPdfOptions,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(cropPdf, inputOf([document_(bytes)]), options, signal);
}

describe('cropping the chosen pages', () => {
  it('narrows one page and leaves the rest alone', async () => {
    // Page 2 of three 400x200 pages. The untouched pages report their media box, which is
    // what pdf-lib falls back to for a page with no crop box of its own.
    const boxes = await cropping(await pdfWithPageSizes([[400, 200], [400, 200], [400, 200]]), {
      pages: [1],
      box: MIDDLE_HALF,
    });
    expect(boxes[0]).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(boxes[1]).toEqual({ x: 100, y: 50, width: 200, height: 100 });
    expect(boxes[2]).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });

  it('narrows every chosen page and nothing else', async () => {
    const boxes = await cropping(
      await pdfWithPageSizes([[400, 200], [400, 200], [400, 200], [400, 200]]),
      { pages: [0, 3], box: MIDDLE_HALF },
    );
    expect(boxes[0]?.width).toBe(200);
    expect(boxes[1]?.width).toBe(400);
    expect(boxes[2]?.width).toBe(400);
    expect(boxes[3]?.width).toBe(200);
  });

  it('crops every page when asked for all', async () => {
    const boxes = await cropping(await pdfWithPageSizes([[400, 200], [400, 200]]), {
      pages: 'all',
      box: MIDDLE_HALF,
    });
    expect(boxes).toEqual([
      { x: 100, y: 50, width: 200, height: 100 },
      { x: 100, y: 50, width: 200, height: 100 },
    ]);
  });

  it('measures the box up from the foot of the page, as PDF user space does', async () => {
    // `bottomFraction` is a distance up from the bottom edge. Read as a distance down from
    // the top, a crop of the header would come out as a crop of the footer.
    const boxes = await cropping(await pdfWithPageSizes([[400, 200]]), {
      pages: 'all',
      box: { leftFraction: 0, bottomFraction: 0.5, widthFraction: 1, heightFraction: 0.5 },
    });
    expect(boxes[0]).toEqual({ x: 0, y: 100, width: 400, height: 100 });
  });

  it('ignores the order and the repeats in a selection', async () => {
    const boxes = await cropping(
      await pdfWithPageSizes([[400, 200], [400, 200], [400, 200]]),
      { pages: [2, 0, 2], box: MIDDLE_HALF },
    );
    expect(boxes.map((box) => box.width)).toEqual([200, 400, 200]);
  });

  it('leaves the page alone for a box that is the whole page', async () => {
    const boxes = await cropping(await pdfWithPageSizes([[400, 200]]), {
      pages: 'all',
      box: WHOLE_PAGE,
    });
    expect(boxes[0]).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });
});

describe('a document whose pages are different sizes', () => {
  it('crops each page proportionally rather than to one page\u2019s measurements', async () => {
    // FR-107's real case and the reason the box is fractions. In absolute points the wider
    // page would be cropped to a corner of itself.
    const boxes = await cropping(await pdfWithPageSizes([[400, 200], [800, 1000]]), {
      pages: 'all',
      box: MIDDLE_HALF,
    });
    expect(boxes[0]).toEqual({ x: 100, y: 50, width: 200, height: 100 });
    expect(boxes[1]).toEqual({ x: 200, y: 250, width: 400, height: 500 });
  });

  it('keeps the same fraction of each page, whatever its shape', async () => {
    const sizes: readonly (readonly [number, number])[] = [
      [400, 200],
      [200, 400],
      [595, 842],
      [1000, 1000],
    ];
    const boxes = await cropping(await pdfWithPageSizes(sizes), {
      pages: 'all',
      box: MIDDLE_HALF,
    });
    for (const [index, size] of sizes.entries()) {
      const box = boxes[index];
      expect(box, `page ${index}`).toBeDefined();
      expect(box?.width, `page ${index}`).toBeCloseTo(size[0] * 0.5, 6);
      expect(box?.height, `page ${index}`).toBeCloseTo(size[1] * 0.5, 6);
    }
  });

  it('crops a landscape page landscape and a portrait page portrait', async () => {
    // The squashing failure, stated as the property that rules it out: the aspect ratio of
    // the kept region is the page's own, because both fractions are the same.
    const boxes = await cropping(await pdfWithPageSizes([[800, 400], [400, 800]]), {
      pages: 'all',
      box: MIDDLE_HALF,
    });
    expect((boxes[0]?.width ?? 0) / (boxes[0]?.height ?? 1)).toBeCloseTo(2, 6);
    expect((boxes[1]?.width ?? 0) / (boxes[1]?.height ?? 1)).toBeCloseTo(0.5, 6);
  });
});

describe('cropping composes', () => {
  it('narrows twice when run twice, rather than measuring against the media box', async () => {
    const once = await pdfWithPageSizes([[400, 200]]);
    const { ctx } = recordingContext();
    const first = await cropPdf.run(
      inputOf([document_(once)]),
      { pages: 'all', box: MIDDLE_HALF },
      ctx,
    );
    const produced = first.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;

    const boxes = await cropping(produced.bytes, { pages: 'all', box: MIDDLE_HALF });
    // Half of a half. Measured against the media box instead, this would still be 200 wide.
    expect(boxes[0]?.width).toBeCloseTo(100, 6);
    expect(boxes[0]?.x).toBeCloseTo(100 + 50, 6);
  });
});

describe('what it leaves alone', () => {
  it('keeps the page count, the order and the sizes', async () => {
    const { ctx } = recordingContext();
    const output = await cropPdf.run(
      inputOf([document_(await numberedPdf(5))]),
      { pages: [2], box: MIDDLE_HALF },
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;
    await expect(pageWidthsOf(produced.bytes)).resolves.toEqual([100, 101, 102, 103, 104]);
  });

  it('does not change the media box, which is the physical page', async () => {
    // Setting it as well would change what the page prints as, which somebody cropping a
    // scan's margins away has not asked for — and would not hide the content any better,
    // because a crop hides rather than removes. See the module heading and FR-122.
    const { ctx } = recordingContext();
    const output = await cropPdf.run(
      inputOf([document_(await pdfWithPageSizes([[400, 200]]))]),
      { pages: 'all', box: MIDDLE_HALF },
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;
    await expect(mediaBoxesOf(produced.bytes)).resolves.toEqual([
      { x: 0, y: 0, width: 400, height: 200 },
    ]);
  });
});

describe('a long document', () => {
  it('crops 500 pages and reports progress for each', async () => {
    // HW-02 and PR-12's case, at the size the budgets are measured against. What is asserted
    // is that the work is per page and reported per page, so a long document is many short
    // tasks with an abort check between them rather than one that cannot be stopped.
    const { ctx, progress } = recordingContext();
    const output = await cropPdf.run(
      inputOf([document_(await numberedPdf(500))]),
      { pages: 'all', box: MIDDLE_HALF },
      ctx,
    );
    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;

    const boxes = await cropBoxesOf(produced.bytes);
    expect(boxes).toHaveLength(500);
    expect(boxes[0]?.width).toBeCloseTo(100 * 0.5, 6);
    expect(boxes[499]?.width).toBeCloseTo(599 * 0.5, 6);

    const processed = progress.filter((report) => report.stage === 'process');
    expect(processed.at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 500,
      total: 500,
    });
  }, 30_000);
});

describe('what it refuses', () => {
  it('refuses an empty selection', async () => {
    const error = await refusal(await numberedPdf(3), { pages: [], box: MIDDLE_HALF });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
  });

  it('refuses a page the document has not got', async () => {
    const error = await refusal(await numberedPdf(3), { pages: [3], box: MIDDLE_HALF });
    expect(error?.detail).toEqual({ expectation: 'page-selection' });
  });

  it.each([
    ['a box with no width', { widthFraction: 0 }],
    ['a box with no height', { heightFraction: 0 }],
    ['a box off the right edge', { leftFraction: 0.8, widthFraction: 0.5 }],
    ['a box off the top edge', { bottomFraction: 0.8, heightFraction: 0.5 }],
    ['a negative left edge', { leftFraction: -0.2 }],
  ])('refuses %s', async (_name, patch) => {
    const error = await refusal(await numberedPdf(3), {
      pages: 'all',
      box: { ...WHOLE_PAGE, ...patch },
    });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'position' } });
  });

  it('refuses a bad box before it opens the document', async () => {
    // A box no page can satisfy is wrong whatever the document holds, and finding out after
    // parsing a large file is a wait for nothing. A damaged document with a bad box reports
    // the box, not the damage.
    const error = await refusal(await truncatedPdf(), {
      pages: 'all',
      box: { ...WHOLE_PAGE, widthFraction: 0 },
    });
    expect(error?.detail).toEqual({ expectation: 'position' });
  });

  it('refuses more than one document', async () => {
    const error = await refusalOf(
      cropPdf,
      inputOf([document_(await numberedPdf(3)), document_(await numberedPdf(3))]),
      { pages: 'all', box: MIDDLE_HALF },
    );
    expect(error?.detail).toEqual({ expectation: 'file-selection' });
  });

  it('refuses a document that is not a PDF', async () => {
    const error = await refusalOf(
      cropPdf,
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { pages: 'all', box: MIDDLE_HALF },
    );
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('asks for the password of an encrypted document', async () => {
    const error = await refusal(await encryptedPdf(), { pages: 'all', box: MIDDLE_HALF });
    expect(error).toEqual({ kind: 'PasswordRequired', detail: {} });
  });

  it('calls a damaged document damaged', async () => {
    expect((await refusal(await truncatedPdf(), { pages: 'all', box: MIDDLE_HALF }))?.kind).toBe(
      'CorruptDocument',
    );
    expect((await refusal(headerOnly(), { pages: 'all', box: MIDDLE_HALF }))?.kind).toBe(
      'CorruptDocument',
    );
  });

  it('carries nothing from the document in a refusal', async () => {
    const error = await refusal(await truncatedPdf(), { pages: 'all', box: MIDDLE_HALF });
    expect(JSON.stringify(error)).not.toContain('input.pdf');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await refusal(
      await numberedPdf(5),
      { pages: 'all', box: MIDDLE_HALF },
      controller.signal,
    );
    expect(error).toBeUndefined();
  });
});

describe('what it calls the result', () => {
  it('derives the name from the input', async () => {
    const { ctx } = recordingContext();
    const output = await cropPdf.run(
      inputOf([document_(await numberedPdf(2), 'scan-001.pdf')]),
      { pages: 'all', box: MIDDLE_HALF },
      ctx,
    );
    expect(output.documents[0]?.suggestedName).toBe('scan-001-cropped.pdf');
  });
});

describeToolInvariants({
  directory: 'crop-pdf',
  shared: ['pdf-lib'],
  run: async () => {
    const { ctx } = recordingContext();
    return cropPdf.run(
      inputOf([document_(await numberedPdf(3))]),
      { pages: 'all', box: MIDDLE_HALF },
      ctx,
    );
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return cropPdf.run(
      inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
      { pages: 'all', box: MIDDLE_HALF },
      ctx,
    );
  },
});
