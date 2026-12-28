/**
 * The signature pad's arithmetic — FR-118.
 */

import { describe, expect, it } from 'vitest';

import { canvasPointOf, inkBoundsOf, withMargin } from './pad.js';

/** An empty RGBA buffer with ink at the given pixels. */
function pixelsWith(width: number, height: number, inked: readonly (readonly [number, number])[]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (const [x, y] of inked) pixels[(y * width + x) * 4 + 3] = 255;
  return pixels;
}

describe('a pointer, in the canvas\u2019s pixels', () => {
  it('scales from the size the canvas is shown at to the size it is drawn at', () => {
    // A 900-pixel canvas shown 300 pixels wide on a phone: a third of the way across is 300.
    expect(
      canvasPointOf(
        { x: 110, y: 70 },
        { left: 10, top: 20, width: 300, height: 100 },
        { width: 900, height: 300 },
      ),
    ).toEqual({ x: 300, y: 150 });
  });

  it('answers with the origin for a canvas shown at no size', () => {
    expect(
      canvasPointOf({ x: 5, y: 5 }, { left: 0, top: 0, width: 0, height: 0 }, { width: 9, height: 3 }),
    ).toEqual({ x: 0, y: 0 });
  });
});

describe('the ink on the pad', () => {
  it('is nothing on an empty pad', () => {
    expect(inkBoundsOf(pixelsWith(4, 3, []), 4, 3)).toBeUndefined();
  });

  it('is the smallest box holding every inked pixel', () => {
    expect(inkBoundsOf(pixelsWith(10, 6, [[2, 1], [7, 4], [5, 2]]), 10, 6)).toEqual({
      x: 2,
      y: 1,
      width: 6,
      height: 4,
    });
  });

  it('counts a faint, anti-aliased edge as ink', () => {
    const pixels = pixelsWith(3, 3, []);
    pixels[(1 * 3 + 1) * 4 + 3] = 1;
    expect(inkBoundsOf(pixels, 3, 3)).toEqual({ x: 1, y: 1, width: 1, height: 1 });
  });
});

describe('the margin round the ink', () => {
  it('grows the box on every side', () => {
    expect(withMargin({ x: 10, y: 10, width: 5, height: 5 }, 4, { width: 100, height: 100 })).toEqual({
      x: 6,
      y: 6,
      width: 13,
      height: 13,
    });
  });

  it('stays inside the canvas', () => {
    expect(withMargin({ x: 1, y: 1, width: 98, height: 8 }, 4, { width: 100, height: 10 })).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 10,
    });
  });
});
