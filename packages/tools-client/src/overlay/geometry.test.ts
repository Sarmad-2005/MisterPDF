/**
 * The rotation-origin correction — FR-108, FR-109, FR-110.
 *
 * One function and one claim: content turns about its own centre rather than about its
 * bottom-left corner. The claim matters because the preview turns about the centre — CSS
 * `transform-origin: center` — and pdf-lib turns about the point it is handed, so without
 * this a watermark previewed in the middle of the page would be drawn off the right-hand
 * edge and the two would disagree at 45 degrees, which is the angle watermarks are drawn at.
 */

import { describe, expect, it } from 'vitest';

import { liesOutside, rotatedOrigin } from './geometry.js';

const SQUARE = Object.freeze({ widthPt: 100, heightPt: 100 });
const A4 = Object.freeze({ x: 0, y: 0, width: 595, height: 842 });

/** The centre of the box an origin and a size describe, which is what should not move. */
const centreOf = (
  origin: { readonly x: number; readonly y: number },
  size: { readonly widthPt: number; readonly heightPt: number },
  rotationDegrees: number,
): { x: number; y: number } => {
  const turned = rotatedOrigin(origin, size, rotationDegrees);
  const radians = (rotationDegrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // Where the centre of the drawn content ends up: the origin pdf-lib is given, plus the
  // half-diagonal rotated by the same angle.
  return {
    x: turned.x + (size.widthPt / 2) * cos - (size.heightPt / 2) * sin,
    y: turned.y + (size.widthPt / 2) * sin + (size.heightPt / 2) * cos,
  };
};

describe('no rotation', () => {
  it('returns the origin untouched, so one code path serves both cases', () => {
    const origin = { x: 37, y: 91 };
    expect(rotatedOrigin(origin, SQUARE, 0)).toBe(origin);
  });
});

describe('the centre stays put', () => {
  it.each([15, 30, 45, 90, 180, -45, -90, 270])(
    'at %i degrees the content is still centred where it was placed',
    (angle) => {
      // The property the whole function exists for, asserted as a property rather than as
      // an expected pair of numbers: whatever the angle, the middle of the drawn content is
      // the middle of the box the anchor chose.
      const origin = { x: 200, y: 300 };
      const centre = centreOf(origin, SQUARE, angle);
      expect(centre.x).toBeCloseTo(origin.x + SQUARE.widthPt / 2, 6);
      expect(centre.y).toBeCloseTo(origin.y + SQUARE.heightPt / 2, 6);
    },
  );

  it('holds for a wide, short box as well as a square one', () => {
    // A line of text is much wider than it is tall, which is the shape this is actually used
    // on, and the shape where a correction that only works for squares would pass unnoticed.
    const wide = { widthPt: 240, heightPt: 12 };
    const origin = { x: 50, y: 60 };
    const centre = centreOf(origin, wide, 45);
    expect(centre.x).toBeCloseTo(origin.x + wide.widthPt / 2, 6);
    expect(centre.y).toBeCloseTo(origin.y + wide.heightPt / 2, 6);
  });
});

describe('what it actually moves', () => {
  it('shifts the origin, because the corner does move even though the centre does not', () => {
    // Stated so the function cannot be "simplified" into returning its argument: the point
    // handed to pdf-lib is not the anchored origin, and that is the entire correction.
    const turned = rotatedOrigin({ x: 0, y: 0 }, SQUARE, 90);
    expect(turned).not.toEqual({ x: 0, y: 0 });
    // A quarter turn anticlockwise about the centre puts the bottom-left corner where the
    // bottom-right was.
    expect(turned.x).toBeCloseTo(100, 6);
    expect(turned.y).toBeCloseTo(0, 6);
  });

  it('turns anticlockwise for a positive angle, as PDF measures it', () => {
    // CSS turns the other way, which is why the preview negates. If this ever turns
    // clockwise, the preview and the output disagree by twice the angle.
    const turned = rotatedOrigin({ x: 0, y: 0 }, { widthPt: 100, heightPt: 20 }, 90);
    expect(turned.x).toBeCloseTo(60, 6);
    expect(turned.y).toBeCloseTo(-40, 6);
  });
});

describe('whether there is anything to draw', () => {
  it('says no for content wholly past each edge', () => {
    expect(liesOutside({ x: -100, y: 0 }, SQUARE, A4)).toBe(true);
    expect(liesOutside({ x: 0, y: -100 }, SQUARE, A4)).toBe(true);
    expect(liesOutside({ x: 595, y: 0 }, SQUARE, A4)).toBe(true);
    expect(liesOutside({ x: 0, y: 842 }, SQUARE, A4)).toBe(true);
  });

  it('says yes for content that merely overhangs, which is allowed', () => {
    // Tiling runs a watermark past the margins on purpose, and content partly off an edge is
    // content somebody asked for. Only the wholly-outside case is worth skipping.
    expect(liesOutside({ x: -50, y: 0 }, SQUARE, A4)).toBe(false);
    expect(liesOutside({ x: 550, y: 800 }, SQUARE, A4)).toBe(false);
  });

  it('says yes for content inside the page', () => {
    expect(liesOutside({ x: 100, y: 100 }, SQUARE, A4)).toBe(false);
  });

  it('measures against the page box it is given, not against the sheet', () => {
    // A cropped page. Content inside the media box but outside the crop box is not visible,
    // and drawing it would grow the file for nothing.
    const cropped = { x: 100, y: 100, width: 200, height: 200 };
    expect(liesOutside({ x: 0, y: 0 }, { widthPt: 50, heightPt: 50 }, cropped)).toBe(true);
    expect(liesOutside({ x: 150, y: 150 }, { widthPt: 50, heightPt: 50 }, cropped)).toBe(false);
  });
});
