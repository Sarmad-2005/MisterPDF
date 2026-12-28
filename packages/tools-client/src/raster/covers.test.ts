/**
 * Cover arithmetic — FR-122.
 *
 * The figures are checked by hand rather than against what the function returns: a 200x100
 * canvas, so a tenth of the width is 20 pixels and a tenth of the height is 10. The tests that
 * matter most are the ones about direction — that every edge moves outward and never in.
 */

import { describe, expect, it } from 'vitest';

import { COVER_BLEED_PX, coverRectFor, coverRectsFor } from './covers.js';

const CANVAS = Object.freeze({ widthPx: 200, heightPx: 100 });

describe('turning a region into pixels', () => {
  it('flips the vertical edge, because PDF measures from the bottom and a canvas from the top', () => {
    // The top tenth of the page, the full width.
    const rect = coverRectFor(
      { leftFraction: 0, bottomFraction: 0.9, widthFraction: 1, heightFraction: 0.1 },
      CANVAS,
    );
    expect(rect.y).toBe(0);
    expect(rect.height).toBe(10 + COVER_BLEED_PX);
  });

  it('grows the region by the bleed on every side that has room', () => {
    const rect = coverRectFor(
      { leftFraction: 0.1, bottomFraction: 0.1, widthFraction: 0.5, heightFraction: 0.5 },
      CANVAS,
    );
    expect(rect).toEqual({
      x: 20 - COVER_BLEED_PX,
      y: 40 - COVER_BLEED_PX,
      width: 100 + 2 * COVER_BLEED_PX,
      height: 50 + 2 * COVER_BLEED_PX,
    });
  });

  it('rounds every edge outward, never inward', () => {
    // 0.1234 of 200 is 24.68 and 0.4321 of it is 86.42: the cover has to reach from below
    // the first to above the second, or a column of partial pixels survives on each side.
    const box = { leftFraction: 0.1234, bottomFraction: 0.333, widthFraction: 0.4321, heightFraction: 0.2468 };
    const rect = coverRectFor(box, CANVAS);
    const left = box.leftFraction * CANVAS.widthPx;
    const right = (box.leftFraction + box.widthFraction) * CANVAS.widthPx;
    const top = (1 - box.bottomFraction - box.heightFraction) * CANVAS.heightPx;
    const bottom = (1 - box.bottomFraction) * CANVAS.heightPx;
    expect(rect.x).toBeLessThanOrEqual(Math.floor(left));
    expect(rect.x + rect.width).toBeGreaterThanOrEqual(Math.ceil(right));
    expect(rect.y).toBeLessThanOrEqual(Math.floor(top));
    expect(rect.y + rect.height).toBeGreaterThanOrEqual(Math.ceil(bottom));
    for (const value of Object.values(rect)) expect(Number.isInteger(value)).toBe(true);
  });

  it('never reaches outside the canvas', () => {
    expect(
      coverRectFor({ leftFraction: 0, bottomFraction: 0, widthFraction: 1, heightFraction: 1 }, CANVAS),
    ).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });

  it('covers a region on a landscape canvas in the same proportions', () => {
    const rect = coverRectFor(
      { leftFraction: 0.5, bottomFraction: 0, widthFraction: 0.5, heightFraction: 0.5 },
      { widthPx: 1000, heightPx: 10 },
    );
    expect(rect).toEqual({ x: 499, y: 4, width: 501, height: 6 });
  });

  it('turns every region on a page, in order', () => {
    const rects = coverRectsFor(
      [
        { leftFraction: 0, bottomFraction: 0, widthFraction: 0.1, heightFraction: 0.1 },
        { leftFraction: 0.5, bottomFraction: 0.5, widthFraction: 0.1, heightFraction: 0.1 },
      ],
      CANVAS,
    );
    expect(rects.map((rect) => rect.x)).toEqual([0, 99]);
  });

  it('has nothing to paint for a page with no regions', () => {
    expect(coverRectsFor([], CANVAS)).toEqual([]);
  });
});
