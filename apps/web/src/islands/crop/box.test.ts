/**
 * What the island hands the tool — FR-107.
 *
 * `cropBoxFrom` is this island's one decision: it turns an anchor, two sizes and two nudges
 * into the `FractionalBox` the tool applies to each page. The component around it is not
 * tested, because this project installs no DOM renderer; the decision is pulled out so that
 * it can be, which is the convention `optionsFrom` in `SplitPdfTool` already follows.
 *
 * What matters is that every box it produces is one the tool will accept. The island's
 * controls and the tool's `checkFractionalBox` are two statements of the same rule, and the
 * one that would hurt is the island producing a box the tool refuses — the person sets a
 * sensible-looking crop, presses the button, and is told their position is invalid.
 */

import { describe, expect, it } from 'vitest';
import { checkFractionalBox, OVERLAY_ANCHORS } from '@misterpdf/core';

import { cropBoxFrom } from '../CropPdfTool.js';

describe('building the box', () => {
  it('keeps the whole page when asked for all of it', () => {
    expect(cropBoxFrom('middle-centre', 100, 100, 0, 0)).toEqual({
      leftFraction: 0,
      bottomFraction: 0,
      widthFraction: 1,
      heightFraction: 1,
    });
  });

  it('centres a smaller box', () => {
    expect(cropBoxFrom('middle-centre', 50, 50, 0, 0)).toEqual({
      leftFraction: 0.25,
      bottomFraction: 0.25,
      widthFraction: 0.5,
      heightFraction: 0.5,
    });
  });

  it('pins a box to the corner its anchor names', () => {
    expect(cropBoxFrom('bottom-left', 50, 50, 0, 0)).toEqual({
      leftFraction: 0,
      bottomFraction: 0,
      widthFraction: 0.5,
      heightFraction: 0.5,
    });
    expect(cropBoxFrom('top-right', 50, 50, 0, 0)).toEqual({
      leftFraction: 0.5,
      bottomFraction: 0.5,
      widthFraction: 0.5,
      heightFraction: 0.5,
    });
  });

  it('reads the top anchor as the top of the page, not the top of the screen', () => {
    // PDF user space measures Y upward. A `top-left` crop that came out with
    // `bottomFraction: 0` would be cropping the footer and calling it the header.
    expect(cropBoxFrom('top-left', 100, 25, 0, 0).bottomFraction).toBeCloseTo(0.75, 10);
    expect(cropBoxFrom('bottom-left', 100, 25, 0, 0).bottomFraction).toBe(0);
  });

  it('moves the box by the nudge, in fractions of the page', () => {
    const box = cropBoxFrom('bottom-left', 50, 50, 10, 20);
    expect(box.leftFraction).toBeCloseTo(0.1, 10);
    expect(box.bottomFraction).toBeCloseTo(0.2, 10);
  });

  it('nudges in the same direction from every anchor', () => {
    for (const anchor of OVERLAY_ANCHORS) {
      const plain = cropBoxFrom(anchor, 50, 50, 0, 0);
      const nudged = cropBoxFrom(anchor, 50, 50, 5, -5);
      expect(nudged.leftFraction - plain.leftFraction, anchor).toBeCloseTo(0.05, 10);
      expect(nudged.bottomFraction - plain.bottomFraction, anchor).toBeCloseTo(-0.05, 10);
    }
  });

  it('keeps width and height independent, so a crop need not be the page\u2019s shape', () => {
    // FR-107 asks for a visually defined box, not a proportional zoom. One slider for both
    // would make "keep the top banner" unexpressible.
    const box = cropBoxFrom('top-centre', 100, 20, 0, 0);
    expect(box.widthFraction).toBe(1);
    expect(box.heightFraction).toBeCloseTo(0.2, 10);
  });
});

describe('every box the controls can produce is one the tool accepts', () => {
  it.each(OVERLAY_ANCHORS)('%s, at every size the controls allow', (anchor) => {
    // The two statements of one rule, checked against each other. The controls are bounded at
    // 1 to 100 per cent with no nudge, which is the state a person reaches by using them
    // rather than by typing into them.
    for (let size = 1; size <= 100; size += 1) {
      const box = cropBoxFrom(anchor, size, size, 0, 0);
      expect(checkFractionalBox(box), `${anchor} at ${size}%`).toBeUndefined();
    }
  });

  it('accepts a box nudged within the page', () => {
    expect(checkFractionalBox(cropBoxFrom('middle-centre', 50, 50, 20, 20))).toBeUndefined();
  });

  it('produces a box the tool refuses once a nudge pushes it off the page', () => {
    // Reachable only by typing, and the refusal is the right outcome rather than a silent
    // clamp: the person asked for a region that is not on the page, and `InvalidInput` tells
    // them which choice to change (UI-10).
    const box = cropBoxFrom('middle-centre', 50, 50, 40, 0);
    expect(checkFractionalBox(box)?.detail).toEqual({ expectation: 'position' });
  });

  it('produces a box the tool refuses for a size of nothing', () => {
    expect(checkFractionalBox(cropBoxFrom('middle-centre', 0, 50, 0, 0))?.detail).toEqual({
      expectation: 'position',
    });
  });
});
