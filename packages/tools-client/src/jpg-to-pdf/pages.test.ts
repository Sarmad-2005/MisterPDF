/**
 * Where an image lands on a page — FR-111.
 *
 * Arithmetic, tested against figures a reader can check: A4 is 595.28 x 841.89 points, and a
 * 1000x500 image fitted into it with a 36pt margin is 523.28 points wide. A test of geometry
 * that asserted whatever the function returned would say nothing at all.
 *
 * The case worth having is the aspect ratio. Every bug available here produces a page with an
 * image on it, and the one that will actually ship is a stretched photograph.
 */

import { describe, expect, it } from 'vitest';

import { checkMargin, MARGIN_BOUNDS, pageSizeFor, placementFor } from './pages.js';

const A4 = Object.freeze({ widthPt: 595.28, heightPt: 841.89 });
const LETTER = Object.freeze({ widthPt: 612, heightPt: 792 });

/** A landscape image, so a bug that swaps the axes is visible. */
const WIDE = Object.freeze({ widthPx: 1000, heightPx: 500 });
const TALL = Object.freeze({ widthPx: 500, heightPx: 1000 });

describe('choosing the page', () => {
  it('uses A4 portrait as given', () => {
    expect(pageSizeFor('a4', 'portrait', WIDE, 0)).toEqual(A4);
  });

  it('turns A4 on its side for landscape', () => {
    expect(pageSizeFor('a4', 'landscape', WIDE, 0)).toEqual({
      widthPt: A4.heightPt,
      heightPt: A4.widthPt,
    });
  });

  it('uses Letter when asked for it', () => {
    expect(pageSizeFor('letter', 'portrait', WIDE, 0)).toEqual(LETTER);
    expect(pageSizeFor('letter', 'landscape', WIDE, 0)).toEqual({
      widthPt: LETTER.heightPt,
      heightPt: LETTER.widthPt,
    });
  });

  it('takes the image\u2019s own shape when asked to match it', () => {
    expect(pageSizeFor('fit', 'portrait', WIDE, 0)).toEqual({ widthPt: 1000, heightPt: 500 });
  });

  it('ignores orientation when it is matching the image', () => {
    // A page that took the image's shape and was then turned on its side would letterbox the
    // image it was shaped around, which is the opposite of what was asked for.
    expect(pageSizeFor('fit', 'landscape', WIDE, 0)).toEqual(
      pageSizeFor('fit', 'portrait', WIDE, 0),
    );
  });

  it('grows a matched page by the margin rather than cropping into it', () => {
    expect(pageSizeFor('fit', 'portrait', WIDE, 20)).toEqual({ widthPt: 1040, heightPt: 540 });
  });

  it('leaves a fixed sheet the size it is, whatever the margin', () => {
    // The margin eats into a sheet and is added around a matched page, which is the one
    // asymmetry in this module and is deliberate: a sheet is a physical size.
    expect(pageSizeFor('a4', 'portrait', WIDE, 72)).toEqual(A4);
  });
});

describe('placing the image', () => {
  it('fills the content box on the limiting axis', () => {
    const placement = placementFor(A4, WIDE, 36);

    // A 1000x500 image on A4 with a 36pt margin is width-limited: 595.28 - 72 = 523.28.
    expect(placement.width).toBeCloseTo(523.28, 2);
    expect(placement.height).toBeCloseTo(261.64, 2);
  });

  it('preserves the aspect ratio', () => {
    // The bug that would otherwise ship: a stretched photograph on every page.
    for (const image of [WIDE, TALL, { widthPx: 4032, heightPx: 3024 }]) {
      const placement = placementFor(A4, image, 36);
      expect(placement.width / placement.height).toBeCloseTo(image.widthPx / image.heightPx, 4);
    }
  });

  it('is limited by height for a tall image, not by width', () => {
    const placement = placementFor(A4, TALL, 36);

    // 841.89 - 72 = 769.89 of content height, and the width follows from the ratio.
    expect(placement.height).toBeCloseTo(769.89, 2);
    expect(placement.width).toBeCloseTo(384.945, 2);
  });

  it('centres the image in the content box', () => {
    const placement = placementFor(A4, WIDE, 36);

    const leftGap = placement.x;
    const rightGap = A4.widthPt - (placement.x + placement.width);
    const bottomGap = placement.y;
    const topGap = A4.heightPt - (placement.y + placement.height);

    expect(leftGap).toBeCloseTo(rightGap, 6);
    expect(bottomGap).toBeCloseTo(topGap, 6);
  });

  it('keeps the image clear of the margin', () => {
    const placement = placementFor(A4, WIDE, 36);

    expect(placement.x).toBeGreaterThanOrEqual(36 - 1e-9);
    expect(placement.y).toBeGreaterThanOrEqual(36 - 1e-9);
    expect(placement.x + placement.width).toBeLessThanOrEqual(A4.widthPt - 36 + 1e-9);
    expect(placement.y + placement.height).toBeLessThanOrEqual(A4.heightPt - 36 + 1e-9);
  });

  it('fills a matched page edge to edge, because the page was built for it', () => {
    const page = pageSizeFor('fit', 'portrait', WIDE, 0);
    const placement = placementFor(page, WIDE, 0);

    expect(placement).toEqual({ x: 0, y: 0, width: 1000, height: 500 });
  });

  it('scales a small image up rather than stranding it in the middle of a sheet', () => {
    // Fitting means fitting. The alternative leaves a postage stamp on an A4 page for every
    // icon, which is worse and harder to explain.
    const placement = placementFor(A4, { widthPx: 10, heightPx: 10 }, 36);

    expect(placement.width).toBeCloseTo(523.28, 2);
  });

  it('places nothing for a degenerate image rather than a NaN box', () => {
    // A zero dimension would divide to infinity and pdf-lib writes the result out as a broken
    // page, which is a corrupt file produced by a successful run.
    const placement = placementFor(A4, { widthPx: 0, heightPx: 100 }, 0);

    expect(placement.width).toBe(0);
    expect(Number.isFinite(placement.x)).toBe(true);
    expect(Number.isFinite(placement.y)).toBe(true);
  });
});

describe('what it refuses as a margin', () => {
  it('accepts no margin and a generous one', () => {
    expect(checkMargin(0)).toBeUndefined();
    expect(checkMargin(72)).toBeUndefined();
    expect(checkMargin(MARGIN_BOUNDS.max)).toBeUndefined();
  });

  it.each([
    ['a negative margin, which would place the image off the sheet', -1],
    ['a margin that leaves no page', MARGIN_BOUNDS.max + 1],
    ['not a number', Number.NaN],
    ['unbounded', Number.POSITIVE_INFINITY],
  ])('refuses %s', (_name, marginPt) => {
    expect(checkMargin(marginPt)).toEqual({
      kind: 'InvalidInput',
      detail: { expectation: 'numeric-value' },
    });
  });

  it('leaves a content box on the narrowest sheet at the largest margin it allows', () => {
    // What the bound is derived from: the last margin that still leaves something to draw on.
    const page = pageSizeFor('a4', 'portrait', WIDE, MARGIN_BOUNDS.max);
    const placement = placementFor(page, WIDE, MARGIN_BOUNDS.max);

    expect(placement.width).toBeGreaterThan(0);
    expect(placement.height).toBeGreaterThan(0);
  });
});
