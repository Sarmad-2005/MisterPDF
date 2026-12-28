/**
 * The overlay preview's one piece of arithmetic — FR-107 to FR-110.
 *
 * What is being asserted is agreement with the output, and the one thing that can break it
 * without anybody noticing is the Y axis. PDF measures upward from the bottom-left corner
 * and CSS measures `top` downward from the top-left, so a placement anchored to the foot of
 * the page draws at the head of the preview if the flip is missing, and at the foot of the
 * page but the wrong distance from it if the flip is applied to the origin rather than to
 * the box's top edge. Both are a preview that lies, and only the first is obvious.
 */

import { describe, expect, it } from 'vitest';
import type { OverlayPlacement } from '@misterpdf/core';

import { previewBoxOf } from './preview.js';

/** A4, which is what the percentages below were worked out against. */
const A4 = Object.freeze({ widthPt: 600, heightPt: 800 });

const NEUTRAL: OverlayPlacement = Object.freeze({
  anchor: 'middle-centre',
  offsetXPt: 0,
  offsetYPt: 0,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

/** A quarter of the page each way, so the arithmetic stays readable. */
const QUARTER = Object.freeze({ widthFraction: 0.25, heightFraction: 0.25 });

describe('the marker lands where the anchor says', () => {
  it('puts a top-left anchor at the top-left of the picture', () => {
    expect(previewBoxOf({ ...NEUTRAL, anchor: 'top-left' }, QUARTER, A4)).toEqual({
      leftPercent: 0,
      topPercent: 0,
      widthPercent: 25,
      heightPercent: 25,
    });
  });

  it('puts a bottom-right anchor at the bottom-right of the picture', () => {
    // The one that catches a missing flip: without it this reads `topPercent: 0`.
    expect(previewBoxOf({ ...NEUTRAL, anchor: 'bottom-right' }, QUARTER, A4)).toEqual({
      leftPercent: 75,
      topPercent: 75,
      widthPercent: 25,
      heightPercent: 25,
    });
  });

  it('centres a middle-centre anchor', () => {
    expect(previewBoxOf(NEUTRAL, QUARTER, A4)).toEqual({
      leftPercent: 37.5,
      topPercent: 37.5,
      widthPercent: 25,
      heightPercent: 25,
    });
  });

  it('keeps the marker inside the picture at every corner', () => {
    for (const anchor of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      const box = previewBoxOf({ ...NEUTRAL, anchor }, QUARTER, A4);
      expect(box.leftPercent, anchor).toBeGreaterThanOrEqual(0);
      expect(box.topPercent, anchor).toBeGreaterThanOrEqual(0);
      expect(box.leftPercent + box.widthPercent, anchor).toBeLessThanOrEqual(100);
      expect(box.topPercent + box.heightPercent, anchor).toBeLessThanOrEqual(100);
    }
  });
});

describe('the Y axis flips exactly once', () => {
  it('moves the marker up the picture when the offset moves it up the page', () => {
    // Upward in PDF is a smaller `top` in CSS. Flipped twice, this would increase.
    const raised = previewBoxOf({ ...NEUTRAL, anchor: 'bottom-left', offsetYPt: 80 }, QUARTER, A4);
    const grounded = previewBoxOf({ ...NEUTRAL, anchor: 'bottom-left' }, QUARTER, A4);
    expect(raised.topPercent).toBeLessThan(grounded.topPercent);
    // 80 of 800 points is a tenth of the page.
    expect(grounded.topPercent - raised.topPercent).toBeCloseTo(10, 10);
  });

  it('measures `top` from the box\u2019s top edge, not from its origin', () => {
    // A footer 40pt up from the foot of an 800pt page, 200pt tall: its top edge is 240pt up,
    // so its CSS top is 560 of 800 — seventy per cent. Flipping the origin instead would
    // give 95%, which looks plausible and puts the footer off the bottom of the preview.
    const box = previewBoxOf(
      { ...NEUTRAL, anchor: 'bottom-left', offsetYPt: 40 },
      { widthFraction: 0.25, heightFraction: 0.25 },
      A4,
    );
    expect(box.topPercent).toBeCloseTo(70, 10);
  });

  it('moves right for a positive X offset', () => {
    const box = previewBoxOf({ ...NEUTRAL, anchor: 'bottom-left', offsetXPt: 60 }, QUARTER, A4);
    expect(box.leftPercent).toBeCloseTo(10, 10);
  });
});

describe('scale', () => {
  it('grows the marker about its anchor rather than off one side', () => {
    const box = previewBoxOf({ ...NEUTRAL, scale: 2 }, QUARTER, A4);
    expect(box.widthPercent).toBe(50);
    expect(box.heightPercent).toBe(50);
    expect(box.leftPercent).toBe(25);
    expect(box.topPercent).toBe(25);
  });

  it('keeps a scaled marker in its corner', () => {
    const box = previewBoxOf({ ...NEUTRAL, anchor: 'bottom-right', scale: 2 }, QUARTER, A4);
    expect(box.leftPercent).toBe(50);
    expect(box.topPercent).toBe(50);
  });
});

describe('a landscape page', () => {
  it('is measured in its own proportions, not the portrait ones', () => {
    // The squashed-preview bug, one layer down from the one `PageThumb` solves: percentages
    // of the wrong edge put a footer up the side of a landscape page.
    const landscape = { widthPt: 800, heightPt: 600 };
    const box = previewBoxOf({ ...NEUTRAL, anchor: 'bottom-centre' }, QUARTER, landscape);
    expect(box.leftPercent).toBeCloseTo(37.5, 10);
    expect(box.topPercent).toBeCloseTo(75, 10);
  });
});

describe('what it does not do', () => {
  it('lets the marker overhang rather than clamping it', () => {
    // Deliberate: somebody is dragging, and a clamped preview stops agreeing with the output
    // at exactly the moment they are looking at it.
    const box = previewBoxOf({ ...NEUTRAL, anchor: 'bottom-left', offsetYPt: -400 }, QUARTER, A4);
    expect(box.topPercent).toBeGreaterThan(100);
  });

  it('ignores opacity and rotation, which are drawn rather than positioned', () => {
    const plain = previewBoxOf(NEUTRAL, QUARTER, A4);
    const styled = previewBoxOf({ ...NEUTRAL, opacity: 0.2, rotationDegrees: 45 }, QUARTER, A4);
    expect(styled).toEqual(plain);
  });
});
