/**
 * The resolution arithmetic and the HW-02 budget — FR-112, FR-113, HW-02, REL-03.
 *
 * This is the module that decides whether a run is attempted, so the tests that matter are
 * the refusals: a page too large for a canvas, and a projected total too large for the heap.
 * Both are `OutOfMemory`, and the stage is what tells them apart for FR-703.
 *
 * The arithmetic half is checked against figures that can be verified by hand — A4 at 300 DPI
 * is 2480x3508 — rather than against whatever the function currently returns, which is the
 * only way a test of arithmetic says anything.
 */

import { describe, expect, it } from 'vitest';

import {
  checkDpi,
  checkRasterBudget,
  checkRasterProduced,
  DEFAULT_DPI,
  DPI_BOUNDS,
  DPI_CHOICES,
  HIGHEST_DPI,
  MAX_CANVAS_PIXELS,
  pixelSizeFor,
  pixelsIn,
  projectedOutputBytes,
  scaleForDpi,
} from './dpi.js';

/** A4, in PDF points: 210mm x 297mm at 72 units to the inch. */
const A4 = Object.freeze({ widthPt: 595.28, heightPt: 841.89 });

const MEGABYTE = 1_024 * 1_024;

describe('the resolutions offered', () => {
  it('offers three, with the default among them', () => {
    expect(DPI_CHOICES).toEqual([72, 150, 300]);
    expect(DPI_CHOICES).toContain(DEFAULT_DPI);
    expect(DPI_CHOICES).toContain(HIGHEST_DPI);
  });

  it('offers nothing outside what it will accept', () => {
    // The interface cannot offer a button the tool refuses, which is the kind of mismatch
    // that produces a route where pressing the obvious thing fails.
    for (const dpi of DPI_CHOICES) {
      expect(checkDpi(dpi), String(dpi)).toBeUndefined();
    }
  });

  it('names the highest offered as the highest it accepts', () => {
    // The HW-02 test is taken at the highest offered resolution, so the two have to agree.
    expect(HIGHEST_DPI).toBe(DPI_BOUNDS.max);
  });
});

describe('turning a resolution into pixels', () => {
  it('treats 72 DPI as one-to-one, because a point is a 72nd of an inch', () => {
    expect(scaleForDpi(72)).toBe(1);
    expect(pixelSizeFor({ widthPt: 200, heightPt: 300 }, 72)).toEqual({
      widthPx: 200,
      heightPx: 300,
    });
  });

  it('renders A4 at 300 DPI at the size a printer expects', () => {
    // 8.27in x 11.69in at 300 DPI. Verifiable by hand, which is the point.
    expect(pixelSizeFor(A4, 300)).toEqual({ widthPx: 2480, heightPx: 3508 });
  });

  it('doubles with the resolution', () => {
    const at150 = pixelSizeFor(A4, 150);
    const at300 = pixelSizeFor(A4, 300);
    expect(at300.widthPx).toBe(at150.widthPx * 2);
  });

  it('never produces a zero-sized canvas', () => {
    // A degenerate page would throw on a zero-height canvas, so it becomes one pixel — a
    // truthful rendering of a page with nothing on it.
    expect(pixelSizeFor({ widthPt: 0.2, heightPt: 0.2 }, 72)).toEqual({
      widthPx: 1,
      heightPx: 1,
    });
  });

  it('counts the pixels of a page', () => {
    expect(pixelsIn({ widthPx: 2480, heightPx: 3508 })).toBe(8_699_840);
    // 2480 x 3508, which is A4 at 300 DPI: 8.7 megapixels, or a 34.8MB bitmap.
    expect(pixelsIn(pixelSizeFor(A4, 300))).toBe(2480 * 3508);
  });
});

describe('what it refuses as a resolution', () => {
  it.each([
    ['nothing at all', 0],
    ['a negative resolution', -300],
    ['below the legibility floor', DPI_BOUNDS.min - 1],
    ['above the measured ceiling', DPI_BOUNDS.max + 1],
    ['not a number', Number.NaN],
    ['unbounded', Number.POSITIVE_INFINITY],
  ])('refuses %s', (_name, dpi) => {
    expect(checkDpi(dpi)).toEqual({
      kind: 'InvalidInput',
      detail: { expectation: 'numeric-value' },
    });
  });

  it('accepts a resolution between the offered ones, for a programmatic caller', () => {
    // FR-601. The interface offering three buttons is not the API deciding what is valid.
    expect(checkDpi(200)).toBeUndefined();
  });
});

describe('the budget, before any page is rendered', () => {
  const affordable = Object.freeze({
    largestPagePixels: pixelsIn(pixelSizeFor(A4, 150)),
    pageCount: 10,
    format: 'jpg' as const,
    maxOutputBytes: 400 * MEGABYTE,
    maxDocuments: 500,
  });

  it('allows a run that fits', () => {
    expect(checkRasterBudget(affordable)).toBeUndefined();
  });

  it('refuses a page too large for a canvas, whatever the page count', () => {
    // Safari on iOS returns a blank canvas rather than throwing, so this refusal is what
    // stands between the user and a successful-looking run that produces white pages.
    expect(
      checkRasterBudget({ ...affordable, largestPagePixels: MAX_CANVAS_PIXELS + 1, pageCount: 1 }),
    ).toEqual({ kind: 'OutOfMemory', detail: { stage: 'process' } });
  });

  it('allows a page exactly at the canvas ceiling', () => {
    expect(
      checkRasterBudget({
        ...affordable,
        largestPagePixels: MAX_CANVAS_PIXELS,
        pageCount: 1,
        maxOutputBytes: 2_048 * MEGABYTE,
      }),
    ).toBeUndefined();
  });

  it('refuses a projected total larger than the heap allows', () => {
    expect(
      checkRasterBudget({ ...affordable, pageCount: 5_000 }),
    ).toEqual({ kind: 'OutOfMemory', detail: { stage: 'assemble' } });
  });

  it('distinguishes the two failures by stage, which is what FR-703 counts', () => {
    const tooBigAPage = checkRasterBudget({
      ...affordable,
      largestPagePixels: MAX_CANVAS_PIXELS * 2,
      pageCount: 1,
    });
    const tooManyPages = checkRasterBudget({ ...affordable, pageCount: 5_000 });
    expect(tooBigAPage?.detail).toEqual({ stage: 'process' });
    expect(tooManyPages?.detail).toEqual({ stage: 'assemble' });
  });

  it('refuses more images than the device will hand out, at any resolution', () => {
    // The limit the byte projection cannot express. These pages are small — 72 dpi on A4 is
    // well under a megapixel — so the projected total fits comfortably, and 4,000 downloads
    // is still not a thing a browser does (HW-02, REL-03).
    expect(
      checkRasterBudget({
        ...affordable,
        largestPagePixels: pixelsIn(pixelSizeFor(A4, 72)),
        pageCount: 4_000,
        maxDocuments: 500,
      }),
    ).toEqual({ kind: 'OutOfMemory', detail: { stage: 'assemble' } });
  });

  it('allows a run at exactly the document ceiling', () => {
    expect(
      checkRasterBudget({
        ...affordable,
        largestPagePixels: pixelsIn(pixelSizeFor(A4, 72)),
        pageCount: 500,
        maxDocuments: 500,
      }),
    ).toBeUndefined();
  });

  it('refuses PNG where it allows JPEG, at the same page count and resolution', () => {
    // The reason FR-112 and FR-113 are separate routes rather than one with a toggle: the
    // choice has a cost, and the cost decides whether a long document converts at all.
    const run = {
      largestPagePixels: pixelsIn(pixelSizeFor(A4, 300)),
      pageCount: 200,
      maxOutputBytes: 400 * MEGABYTE,
      maxDocuments: 500,
    };
    expect(checkRasterBudget({ ...run, format: 'jpg' })).toBeUndefined();
    expect(checkRasterBudget({ ...run, format: 'png' })?.detail).toEqual({ stage: 'assemble' });
  });
});

describe('the projection', () => {
  it('scales with the page count', () => {
    const one = projectedOutputBytes(1_000_000, 1, 'jpg');
    expect(projectedOutputBytes(1_000_000, 10, 'jpg')).toBe(one * 10);
  });

  it('scales with the pixels', () => {
    const small = projectedOutputBytes(1_000_000, 1, 'png');
    expect(projectedOutputBytes(4_000_000, 1, 'png')).toBe(small * 4);
  });

  it('puts PNG above JPEG for the same page', () => {
    expect(projectedOutputBytes(8_000_000, 1, 'png')).toBeGreaterThan(
      projectedOutputBytes(8_000_000, 1, 'jpg'),
    );
  });

  it('projects nothing for no pages', () => {
    expect(projectedOutputBytes(8_000_000, 0, 'jpg')).toBe(0);
  });
});

describe('the measurement, part-way through a run', () => {
  it('allows a total within the ceiling', () => {
    expect(checkRasterProduced(100, 1_000)).toBeUndefined();
    expect(checkRasterProduced(1_000, 1_000)).toBeUndefined();
  });

  it('refuses a real total that has overrun what the projection allowed', () => {
    // The case the projection cannot catch: a document of photographs encodes larger than the
    // median it assumed.
    expect(checkRasterProduced(1_001, 1_000)).toEqual({
      kind: 'OutOfMemory',
      detail: { stage: 'assemble' },
    });
  });
});
