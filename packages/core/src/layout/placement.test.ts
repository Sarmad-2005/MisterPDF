/**
 * Placement geometry — FR-107 to FR-110.
 *
 * The arithmetic one preview and four tools share. It is tested here rather than through any
 * of them because the property that matters is agreement: the preview and the output are the
 * same function over the same numbers, and a test that went through a tool would only prove
 * the tool calls it.
 *
 * Two themes. The anchor positions a *box* rather than a point, which is the thing that is
 * easy to get wrong and invisible when it is wrong — content anchored top-right hangs off
 * the top-right corner instead of sitting inside it. And a fractional crop box is applied to
 * each page's own size, which is what makes a document of mixed page sizes come out
 * proportionally cropped rather than with one page ruined.
 */

import { describe, expect, it } from 'vitest';

import {
  anchorFractionsOf,
  anchoredOrigin,
  boxWithin,
  checkFractionalBox,
  checkOverlayPlacement,
  OVERLAY_ANCHORS,
  WHOLE_PAGE,
  type FractionalBox,
  type OverlayAnchor,
  type OverlayPlacement,
} from './placement.js';

/** A4 at the origin, which is what most of these are measured against. */
const A4 = Object.freeze({ x: 0, y: 0, width: 595, height: 842 });

/** A placement that does nothing, so a test changes one field and sees only that. */
const NEUTRAL: OverlayPlacement = Object.freeze({
  anchor: 'middle-centre',
  offsetXPt: 0,
  offsetYPt: 0,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

const at = (anchor: OverlayAnchor, content = { widthPt: 100, heightPt: 50 }) =>
  anchoredOrigin({ ...NEUTRAL, anchor }, A4, content);

describe('the nine anchors', () => {
  it('names nine of them, each a vertical and a horizontal', () => {
    expect(OVERLAY_ANCHORS).toHaveLength(9);
    expect(new Set(OVERLAY_ANCHORS).size).toBe(9);
    for (const anchor of OVERLAY_ANCHORS) {
      expect(anchor, anchor).toMatch(/^(top|middle|bottom)-(left|centre|right)$/);
    }
  });

  it.each(OVERLAY_ANCHORS)('%s resolves to fractions on both axes', (anchor) => {
    const fractions = anchorFractionsOf(anchor);
    expect([0, 0.5, 1]).toContain(fractions.x);
    expect([0, 0.5, 1]).toContain(fractions.y);
  });

  it('reads the corners as corners', () => {
    expect(anchorFractionsOf('top-left')).toEqual({ x: 0, y: 1 });
    expect(anchorFractionsOf('bottom-right')).toEqual({ x: 1, y: 0 });
    expect(anchorFractionsOf('middle-centre')).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('an anchor positions the content box, not a point', () => {
  it('puts the bottom-left corner at the page origin', () => {
    expect(at('bottom-left')).toEqual({ x: 0, y: 0 });
  });

  it('keeps top-right content inside the page rather than hanging off it', () => {
    // The whole reason `anchoredOrigin` takes a `ContentSize`. Anchoring the origin would
    // give { x: 595, y: 842 } and draw the entire watermark outside the page.
    expect(at('top-right')).toEqual({ x: 595 - 100, y: 842 - 50 });
  });

  it('centres content on both axes', () => {
    expect(at('middle-centre')).toEqual({ x: (595 - 100) / 2, y: (842 - 50) / 2 });
  });

  it('centres on one axis and pins the other', () => {
    expect(at('bottom-centre')).toEqual({ x: (595 - 100) / 2, y: 0 });
    expect(at('middle-left')).toEqual({ x: 0, y: (842 - 50) / 2 });
  });

  it('respects a page box that does not start at the origin', () => {
    // A cropped page. The content follows the box it is given, not the sheet it came from.
    const inset = { x: 20, y: 30, width: 200, height: 100 };
    const origin = anchoredOrigin({ ...NEUTRAL, anchor: 'bottom-left' }, inset, {
      widthPt: 10,
      heightPt: 10,
    });
    expect(origin).toEqual({ x: 20, y: 30 });
  });
});

describe('offsets translate, in one direction each, whatever the anchor', () => {
  it('moves right and up for positive values', () => {
    const moved = anchoredOrigin(
      { ...NEUTRAL, anchor: 'bottom-left', offsetXPt: 36, offsetYPt: 36 },
      A4,
      { widthPt: 100, heightPt: 50 },
    );
    expect(moved).toEqual({ x: 36, y: 36 });
  });

  it('expresses a margin from the foot of the page, which is what a page number wants', () => {
    const footer = anchoredOrigin({ ...NEUTRAL, anchor: 'bottom-centre', offsetYPt: 36 }, A4, {
      widthPt: 40,
      heightPt: 12,
    });
    expect(footer.y).toBe(36);
  });

  it('means the same thing at every anchor', () => {
    // The property that makes one coordinate system worth having: the offset is not
    // reinterpreted as an inset depending on which corner was chosen.
    for (const anchor of OVERLAY_ANCHORS) {
      const plain = at(anchor);
      const nudged = anchoredOrigin({ ...NEUTRAL, anchor, offsetXPt: 7, offsetYPt: -3 }, A4, {
        widthPt: 100,
        heightPt: 50,
      });
      expect(nudged.x - plain.x, anchor).toBe(7);
      expect(nudged.y - plain.y, anchor).toBe(-3);
    }
  });

  it('places content off the page when asked, rather than clamping', () => {
    // Deliberate: a clamped preview stops agreeing with the output at exactly the moment
    // somebody is dragging the control and watching it.
    const off = anchoredOrigin({ ...NEUTRAL, anchor: 'bottom-left', offsetYPt: -500 }, A4, {
      widthPt: 10,
      heightPt: 10,
    });
    expect(off.y).toBe(-500);
  });
});

describe('scale changes the box the anchor is positioning', () => {
  it('re-centres scaled content rather than growing it off one side', () => {
    const scaled = anchoredOrigin({ ...NEUTRAL, anchor: 'middle-centre', scale: 2 }, A4, {
      widthPt: 100,
      heightPt: 50,
    });
    expect(scaled).toEqual({ x: (595 - 200) / 2, y: (842 - 100) / 2 });
  });

  it('keeps scaled content inside a corner', () => {
    const scaled = anchoredOrigin({ ...NEUTRAL, anchor: 'top-right', scale: 2 }, A4, {
      widthPt: 100,
      heightPt: 50,
    });
    expect(scaled).toEqual({ x: 595 - 200, y: 842 - 100 });
  });
});

describe('what a placement must satisfy', () => {
  it('accepts a neutral placement', () => {
    expect(checkOverlayPlacement(NEUTRAL)).toBeUndefined();
  });

  it.each(OVERLAY_ANCHORS)('accepts %s', (anchor) => {
    expect(checkOverlayPlacement({ ...NEUTRAL, anchor })).toBeUndefined();
  });

  it('refuses an anchor that is not one of the nine', () => {
    // Only FR-601's callers can produce this; the grid cannot. `as` rather than a real value
    // because the whole point is that the type forbids it and a JSON body does not.
    const error = checkOverlayPlacement({ ...NEUTRAL, anchor: 'middle' as OverlayAnchor });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'position' } });
  });

  it.each([
    ['opacity', { opacity: -0.1 }],
    ['opacity', { opacity: 1.1 }],
    ['rotation', { rotationDegrees: 400 }],
    ['rotation', { rotationDegrees: Number.NaN }],
    ['scale', { scale: 0 }],
    ['scale', { scale: -1 }],
    ['scale', { scale: 100 }],
  ])('refuses an out-of-range %s', (_name, patch) => {
    const error = checkOverlayPlacement({ ...NEUTRAL, ...patch });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'numeric-value' } });
  });

  it('refuses an offset that is not a number', () => {
    expect(checkOverlayPlacement({ ...NEUTRAL, offsetXPt: Number.NaN })?.detail).toEqual({
      expectation: 'position',
    });
    expect(
      checkOverlayPlacement({ ...NEUTRAL, offsetYPt: Number.POSITIVE_INFINITY })?.detail,
    ).toEqual({ expectation: 'position' });
  });

  it('accepts the edges of each range, which is where an off-by-one would show', () => {
    expect(checkOverlayPlacement({ ...NEUTRAL, opacity: 0 })).toBeUndefined();
    expect(checkOverlayPlacement({ ...NEUTRAL, opacity: 1 })).toBeUndefined();
    expect(checkOverlayPlacement({ ...NEUTRAL, rotationDegrees: -360 })).toBeUndefined();
    expect(checkOverlayPlacement({ ...NEUTRAL, scale: 0.01 })).toBeUndefined();
  });

  it('carries nothing but an expectation in a refusal', () => {
    // SEC-11, FR-720: an error detail is numbers and enumerated literals, and a placement
    // refusal must not start reporting the value it refused.
    const error = checkOverlayPlacement({ ...NEUTRAL, scale: 99 });
    expect(Object.keys(error?.detail ?? {})).toEqual(['expectation']);
  });
});

describe('a fractional crop box', () => {
  const half: FractionalBox = Object.freeze({
    leftFraction: 0.25,
    bottomFraction: 0.25,
    widthFraction: 0.5,
    heightFraction: 0.5,
  });

  it('accepts the whole page, which is where a crop starts', () => {
    expect(checkFractionalBox(WHOLE_PAGE)).toBeUndefined();
  });

  it('resolves against the page it is given', () => {
    expect(boxWithin(A4, half)).toEqual({
      x: 595 * 0.25,
      y: 842 * 0.25,
      width: 595 * 0.5,
      height: 842 * 0.5,
    });
  });

  it('crops pages of different sizes proportionally', () => {
    // FR-107's real case and the reason the box is fractions rather than points. The same
    // box in absolute points would crop the wider page to a corner of itself.
    const a4 = boxWithin(A4, half);
    const a3 = boxWithin({ x: 0, y: 0, width: 842, height: 1191 }, half);
    expect(a4.width / 595).toBeCloseTo(a3.width / 842, 10);
    expect(a4.height / 842).toBeCloseTo(a3.height / 1191, 10);
  });

  it('measures against the box the page already has, so cropping twice narrows twice', () => {
    const once = boxWithin(A4, half);
    const twice = boxWithin(once, half);
    expect(twice.width).toBeCloseTo(595 * 0.25, 10);
    expect(twice.x).toBeCloseTo(595 * 0.25 + 595 * 0.5 * 0.25, 10);
  });

  it('leaves the whole page alone', () => {
    expect(boxWithin(A4, WHOLE_PAGE)).toEqual(A4);
  });

  it.each([
    ['no width', { widthFraction: 0 }],
    ['no height', { heightFraction: 0 }],
    ['a sliver below the minimum', { widthFraction: 0.001 }],
    ['a negative left edge', { leftFraction: -0.1 }],
    ['a negative bottom edge', { bottomFraction: -0.1 }],
    ['a right edge past the page', { leftFraction: 0.8, widthFraction: 0.5 }],
    ['a top edge past the page', { bottomFraction: 0.8, heightFraction: 0.5 }],
    ['a value that is not a number', { widthFraction: Number.NaN }],
  ])('refuses %s', (_name, patch) => {
    const error = checkFractionalBox({ ...WHOLE_PAGE, ...patch });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'position' } });
  });

  it('accepts a box that exactly fills the page, which is the boundary', () => {
    expect(
      checkFractionalBox({
        leftFraction: 0,
        bottomFraction: 0,
        widthFraction: 1,
        heightFraction: 1,
      }),
    ).toBeUndefined();
  });
});
