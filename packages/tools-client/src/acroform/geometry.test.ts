/**
 * Where a widget sits, as fractions of the visible page.
 */

import { describe, expect, it } from 'vitest';

import { fractionsOf, normalisedBox } from './geometry.js';

describe('a box as fractions of a page', () => {
  it('measures from the lower-left corner of the page it is given', () => {
    expect(
      fractionsOf({ x: 0, y: 0, width: 200, height: 400 }, { x: 50, y: 100, width: 100, height: 40 }),
    ).toEqual({ leftFraction: 0.25, bottomFraction: 0.25, widthFraction: 0.5, heightFraction: 0.1 });
  });

  it('measures against a crop box that does not start at the origin', () => {
    // The case that matters: a trimmed scan. Measured against the media box, the field would be
    // drawn 10% off from where the reader shows it.
    expect(
      fractionsOf({ x: 20, y: 40, width: 100, height: 100 }, { x: 30, y: 50, width: 10, height: 10 }),
    ).toEqual({ leftFraction: 0.1, bottomFraction: 0.1, widthFraction: 0.1, heightFraction: 0.1 });
  });

  it('does not clamp a widget that hangs off the visible page', () => {
    const box = fractionsOf(
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 90, y: -10, width: 20, height: 20 },
    );
    expect(box.leftFraction).toBe(0.9);
    expect(box.bottomFraction).toBe(-0.1);
    expect(box.leftFraction + box.widthFraction).toBeCloseTo(1.1);
  });

  it('answers with zeros, not infinities, for a page with no area', () => {
    const box = fractionsOf({ x: 0, y: 0, width: 0, height: 100 }, { x: 1, y: 1, width: 1, height: 1 });
    expect(Object.values(box).every((value) => value === 0)).toBe(true);
  });
});

describe('a rectangle with its corners either way round', () => {
  it('is the same box whichever corner came first (ISO 32000-1 7.9.5)', () => {
    expect(normalisedBox({ x: 150, y: 90, width: -100, height: -40 })).toEqual({
      x: 50,
      y: 50,
      width: 100,
      height: 40,
    });
  });

  it('leaves an ordinary box alone', () => {
    const box = { x: 1, y: 2, width: 3, height: 4 };
    expect(normalisedBox(box)).toEqual(box);
  });
});
