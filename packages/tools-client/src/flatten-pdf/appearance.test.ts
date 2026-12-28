/**
 * The appearance transform — FR-120, ISO 32000-1 §12.5.5.
 *
 * Pure geometry, so it is tested as geometry: the cases that distinguish the specification's
 * algorithm from "draw it at `/Rect`" are a rotated `/Matrix` and a `/BBox` that does not start
 * at the origin, and both are here. A tool that skipped step 1 or step 2 passes the identity
 * case and fails these.
 */

import { describe, expect, it } from 'vitest';

import {
  appearanceTransform,
  boxOf,
  mappedBounds,
  transformOf,
  IDENTITY,
  type Box,
} from './appearance.js';

/** Where a point in appearance space lands on the page. */
function place(
  rect: Box,
  bbox: Box,
  matrix = IDENTITY,
): (x: number, y: number) => readonly [number, number] {
  const t = appearanceTransform(rect, bbox, matrix);
  // The form XObject's own `/Matrix` is applied by `Do`, so a point's page position is the
  // matrix first and then the transform this returns — the same order a viewer uses.
  return (x, y) => {
    const mx = matrix.a * x + matrix.c * y + matrix.e;
    const my = matrix.b * x + matrix.d * y + matrix.f;
    return [t.a * mx + t.c * my + t.e, t.b * mx + t.d * my + t.f];
  };
}

const UNIT: Box = { x0: 0, y0: 0, x1: 10, y1: 10 };

describe('boxOf', () => {
  it('reads a rectangle', () => {
    expect(boxOf([1, 2, 3, 4])).toEqual({ x0: 1, y0: 2, x1: 3, y1: 4 });
  });

  it('puts the corners the right way round', () => {
    // Producers write `/Rect` either way round and readers are required to normalise it.
    // Taken at face value this is a negative width and a stamp drawn off the page.
    expect(boxOf([3, 4, 1, 2])).toEqual({ x0: 1, y0: 2, x1: 3, y1: 4 });
  });

  it('refuses a short array', () => {
    expect(boxOf([1, 2, 3])).toBeUndefined();
  });

  it('refuses a value that is not finite', () => {
    // `NaN` in a content stream is a corrupt page, not a misplaced stamp.
    expect(boxOf([1, 2, 3, Number.NaN])).toBeUndefined();
    expect(boxOf([1, 2, 3, Number.POSITIVE_INFINITY])).toBeUndefined();
  });
});

describe('transformOf', () => {
  it('reads six numbers', () => {
    expect(transformOf([1, 2, 3, 4, 5, 6])).toEqual({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 });
  });

  it('refuses five', () => {
    expect(transformOf([1, 2, 3, 4, 5])).toBeUndefined();
  });
});

describe('mappedBounds', () => {
  it('is the box itself under the identity', () => {
    expect(mappedBounds(UNIT, IDENTITY)).toEqual(UNIT);
  });

  it('is the bounding box of the mapped corners, not the mapped corners', () => {
    // A quarter turn: the box lands in the second quadrant, and its *bounds* are what the
    // next step scales. Mapping only two corners would give the same answer for a rotation
    // and a reflection.
    const quarterTurn = { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 };
    expect(mappedBounds(UNIT, quarterTurn)).toEqual({ x0: -10, y0: 0, x1: 0, y1: 10 });
  });
});

describe('appearanceTransform', () => {
  it('maps the appearance onto the rectangle', () => {
    const rect: Box = { x0: 100, y0: 200, x1: 300, y1: 300 };
    const at = place(rect, UNIT);

    expect(at(0, 0)).toEqual([100, 200]);
    expect(at(10, 10)).toEqual([300, 300]);
    expect(at(5, 5)).toEqual([200, 250]);
  });

  it('handles a /BBox that does not start at the origin', () => {
    // The case a "draw it at /Rect" implementation gets wrong: the offset has to come out,
    // or the appearance is drawn shifted by its own origin.
    const rect: Box = { x0: 0, y0: 0, x1: 100, y1: 100 };
    const at = place(rect, { x0: 20, y0: 20, x1: 40, y1: 40 });

    expect(at(20, 20)).toEqual([0, 0]);
    expect(at(40, 40)).toEqual([100, 100]);
  });

  it('keeps a rotated appearance inside its rectangle', () => {
    // The corners move, but the rotated box still lands exactly on `/Rect`. This is what
    // composing `/Matrix` twice would break.
    const rect: Box = { x0: 10, y0: 10, x1: 50, y1: 30 };
    const quarterTurn = { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 };
    const at = place(rect, UNIT, quarterTurn);

    const corners = [at(0, 0), at(10, 0), at(10, 10), at(0, 10)];
    for (const [x, y] of corners) {
      expect(x).toBeGreaterThanOrEqual(rect.x0 - 1e-9);
      expect(x).toBeLessThanOrEqual(rect.x1 + 1e-9);
      expect(y).toBeGreaterThanOrEqual(rect.y0 - 1e-9);
      expect(y).toBeLessThanOrEqual(rect.y1 + 1e-9);
    }
    // And fills it: the four corners between them touch all four edges.
    expect(Math.min(...corners.map(([x]) => x))).toBeCloseTo(rect.x0);
    expect(Math.max(...corners.map(([x]) => x))).toBeCloseTo(rect.x1);
    expect(Math.min(...corners.map(([, y]) => y))).toBeCloseTo(rect.y0);
    expect(Math.max(...corners.map(([, y]) => y))).toBeCloseTo(rect.y1);
  });

  it('does not divide by zero on a flat appearance', () => {
    const flat = appearanceTransform({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 5, y0: 0, x1: 5, y1: 10 }, IDENTITY);
    expect(Number.isFinite(flat.a)).toBe(true);
    expect(flat.a).toBe(1);
    expect(flat.d).toBe(1);
  });
});
