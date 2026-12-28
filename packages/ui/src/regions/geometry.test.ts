/**
 * Region drawer geometry — FR-122.
 *
 * Checked against figures worked by hand on a 200x100 preview placed at (10, 20).
 */

import { describe, expect, it } from 'vitest';

import { boxBetween, cssBoxOf, isDrawnBox, MIN_DRAWN_SIDE, previewPointOf } from './geometry.js';

const RECT = Object.freeze({ left: 10, top: 20, width: 200, height: 100 });

describe('previewPointOf', () => {
  it('measures from the top-left corner of the preview', () => {
    expect(previewPointOf({ x: 110, y: 45 }, RECT)).toEqual({ x: 0.5, y: 0.25 });
  });

  it('clamps a pointer that has run off the preview to its edge', () => {
    expect(previewPointOf({ x: -50, y: 500 }, RECT)).toEqual({ x: 0, y: 1 });
  });

  it('answers something sane for a preview with no size yet', () => {
    expect(previewPointOf({ x: 5, y: 5 }, { ...RECT, width: 0 })).toEqual({ x: 0, y: 0 });
  });
});

describe('boxBetween', () => {
  it('turns a drag down and to the right into a box measured from the bottom', () => {
    // From a quarter across and a tenth down, to three quarters across and halfway down.
    expect(boxBetween({ x: 0.25, y: 0.1 }, { x: 0.75, y: 0.5 })).toEqual({
      leftFraction: 0.25,
      bottomFraction: 0.5,
      widthFraction: 0.5,
      heightFraction: 0.4,
    });
  });

  it('gives the same box whichever corner the drag started from', () => {
    const forward = boxBetween({ x: 0.25, y: 0.1 }, { x: 0.75, y: 0.5 });
    expect(boxBetween({ x: 0.75, y: 0.5 }, { x: 0.25, y: 0.1 })).toEqual(forward);
    expect(boxBetween({ x: 0.75, y: 0.1 }, { x: 0.25, y: 0.5 })).toEqual(forward);
  });
});

describe('isDrawnBox', () => {
  it('ignores a tap', () => {
    expect(isDrawnBox(boxBetween({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }))).toBe(false);
  });

  it('ignores a slip along one axis', () => {
    expect(isDrawnBox(boxBetween({ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 + MIN_DRAWN_SIDE / 2 }))).toBe(false);
  });

  it('keeps a real drag', () => {
    expect(isDrawnBox(boxBetween({ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.15 }))).toBe(true);
  });
});

describe('cssBoxOf', () => {
  it('places a box from the top-left, in percentages', () => {
    expect(
      cssBoxOf({ leftFraction: 0.25, bottomFraction: 0.5, widthFraction: 0.5, heightFraction: 0.4 }),
    ).toEqual({ left: '25%', top: '10%', width: '50%', height: '40%' });
  });

  it('round-trips with boxBetween', () => {
    const box = boxBetween({ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.9 });
    const css = cssBoxOf(box);
    expect(parseFloat(css.top)).toBeCloseTo(30);
    expect(parseFloat(css.left)).toBeCloseTo(20);
  });
});
