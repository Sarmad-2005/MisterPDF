/**
 * Where on a rendered page a cover is painted — FR-122.
 *
 * A cover is a region the user asked to have removed, measured as a fraction of the page as it
 * is shown: pdf.js's viewport, which is the crop box with the page's rotation applied. That is
 * the frame the user drew in, because the preview they drew on was rendered through the same
 * viewport, so no rotation or box arithmetic stands between what they marked and what is
 * painted.
 *
 * This module turns those fractions into whole canvas pixels. It is the part of painting that
 * has a decision in it, kept out of `canvas.ts` so it runs under test like the rest of the
 * resolution arithmetic does.
 *
 * ## Why the rectangle is rounded outward and then grown
 *
 * Because the failure is asymmetric. A cover one pixel too large blacks out one pixel of
 * margin nobody will miss. A cover one pixel too small leaves a sliver of anti-aliased glyph
 * along its edge — the top of a digit, the tail of a letter — and enough slivers make a string
 * guessable. So the left and top edges are floored, the right and bottom edges are ceiled, and
 * the result is grown by `COVER_BLEED_PX` on every side before it is clipped to the canvas.
 *
 * > FR-122, PR-12
 */

import type { FractionalBox } from '@misterpdf/core';

import type { PageSizePx } from './dpi.js';

/** A rectangle in canvas pixels, from the top-left corner, as a 2D context measures it. */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * How far past the drawn region a cover reaches, in pixels.
 *
 * One pixel covers the anti-aliased fringe a glyph leaves on the pixel next to its outline;
 * see the heading for why erring large is the only safe direction.
 */
export const COVER_BLEED_PX = 1; // config-exempt: safety margin against anti-aliasing, not a setting

/**
 * The pixels one region covers on a page rendered at `size`.
 *
 * `FractionalBox` measures from the bottom-left, as PDF does; a canvas measures from the
 * top-left, so the vertical edge flips here, once.
 */
export function coverRectFor(box: FractionalBox, size: PageSizePx): PixelRect {
  const left = Math.floor(box.leftFraction * size.widthPx) - COVER_BLEED_PX;
  const right = Math.ceil((box.leftFraction + box.widthFraction) * size.widthPx) + COVER_BLEED_PX;
  const top =
    Math.floor((1 - box.bottomFraction - box.heightFraction) * size.heightPx) - COVER_BLEED_PX;
  const bottom = Math.ceil((1 - box.bottomFraction) * size.heightPx) + COVER_BLEED_PX;

  const x = Math.max(0, left);
  const y = Math.max(0, top);
  return {
    x,
    y,
    width: Math.max(0, Math.min(size.widthPx, right) - x),
    height: Math.max(0, Math.min(size.heightPx, bottom) - y),
  };
}

/** Every region on one page, as pixels. Empty for a page with nothing to cover. */
export function coverRectsFor(
  boxes: readonly FractionalBox[],
  size: PageSizePx,
): readonly PixelRect[] {
  return boxes.map((box) => coverRectFor(box, size));
}
