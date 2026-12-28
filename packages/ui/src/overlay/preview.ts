/**
 * Turning a placement into a box on screen — FR-107 to FR-110.
 *
 * The one piece of the overlay positioner with a decision in it, pulled out so it can be
 * tested: this project installs no DOM renderer, so a component is the one thing in the
 * system that cannot be exercised, and the right amount of untested logic is as close to
 * none as the framework allows. It is the convention `PageSelector` already follows — the
 * selection arithmetic is `selection.ts` and the component is markup and three handlers.
 *
 * ## Why it delegates rather than computing
 *
 * `anchoredOrigin` in `packages/core` is the geometry, and the preview must not have a
 * second copy of it. The preview and the tool are the same function over the same numbers,
 * which is the only arrangement in which "what you see is what you get" is a property of the
 * code rather than of two people's care. What is left here is the unit conversion: points
 * into percentages of the picture, and PDF's upward Y into CSS's downward one.
 *
 * ## The Y axis flips exactly once
 *
 * PDF user space measures Y upward from the bottom-left corner; CSS measures `top` downward
 * from the top-left. Every bug in this file's history would be the flip happening twice or
 * not at all, which is why `topPercent` is derived from the box's *top* edge rather than
 * from its origin — stated once, here, and asserted in `preview.test.ts`.
 */

import {
  anchoredOrigin,
  type ContentSize,
  type OverlayPlacement,
  type PageBox,
} from '@misterpdf/core';

/**
 * How large the placed content is, as a fraction of the page it sits on.
 *
 * Fractions rather than points because what the preview is told has to survive a document of
 * mixed page sizes: a watermark sized to a quarter of the page is a quarter of each page,
 * and the preview is of one page. The tool resolves the same fractions against each real
 * page, so the two agree without the preview knowing which page the person will look at.
 */
export interface OverlayExtent {
  readonly widthFraction: number;
  readonly heightFraction: number;
}

/** Where to draw the marker, as percentages of the preview picture. */
export interface PreviewBox {
  readonly leftPercent: number;
  readonly topPercent: number;
  readonly widthPercent: number;
  readonly heightPercent: number;
}

/** The page the preview is of, in its own units. */
export interface PreviewPage {
  readonly widthPt: number;
  readonly heightPt: number;
}

const PERCENT = 100; // config-exempt: a percentage is per hundred

/**
 * Where the marker goes, in percentages of the picture.
 *
 * Nothing is clamped, deliberately and for the reason `anchoredOrigin` clamps nothing: a
 * marker dragged off the edge of the page is a thing somebody is in the middle of doing, and
 * a preview that quietly pinned it to the edge would stop agreeing with the output at
 * exactly the moment they are watching it. The CSS the component writes lets it overhang.
 */
export function previewBoxOf(
  placement: OverlayPlacement,
  extent: OverlayExtent,
  page: PreviewPage,
): PreviewBox {
  const box: PageBox = { x: 0, y: 0, width: page.widthPt, height: page.heightPt };
  const content: ContentSize = {
    widthPt: extent.widthFraction * page.widthPt,
    heightPt: extent.heightFraction * page.heightPt,
  };

  // The same call the tool makes, against the same numbers. Scale is applied inside it, so
  // the drawn size below has to apply it too or the box and its contents disagree.
  const origin = anchoredOrigin(placement, box, content);
  const drawnWidth = content.widthPt * placement.scale;
  const drawnHeight = content.heightPt * placement.scale;

  return {
    leftPercent: (origin.x / page.widthPt) * PERCENT,
    // The flip, stated once. `origin.y` is the box's bottom edge measured upward; CSS wants
    // its top edge measured downward, which is the page height less the box's top edge.
    topPercent: ((page.heightPt - (origin.y + drawnHeight)) / page.heightPt) * PERCENT,
    widthPercent: (drawnWidth / page.widthPt) * PERCENT,
    heightPercent: (drawnHeight / page.heightPt) * PERCENT,
  };
}
