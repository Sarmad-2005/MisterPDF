/**
 * Turning an anchored box into the point pdf-lib wants — FR-108, FR-109, FR-110.
 *
 * One function, and it exists because of a mismatch worth stating plainly: `anchoredOrigin`
 * in `packages/core` positions a box, and pdf-lib rotates about the point you hand it. If a
 * tool passed the anchored origin straight to `drawText` with a `rotate`, the content would
 * swing about its own bottom-left corner — so a watermark at 45 degrees would leave the
 * middle of the page and end up somewhere off the right-hand edge, while the preview, which
 * uses CSS `transform-origin: center`, showed it in the middle.
 *
 * The preview is not wrong. Rotating about the centre is what anybody means by rotating a
 * watermark, and it is what the nine-point anchor implies: the thing stays where it was put.
 * So the correction happens here, once, for all three tools that draw something rotatable.
 *
 * Pure arithmetic over numbers, so it is tested directly rather than through a tool.
 */

import type { ContentSize, PageBox } from '@misterpdf/core';

/** Radians in a degree. Fixed by trigonometry, not a tunable value. */
const RADIANS_PER_DEGREE = Math.PI / 180; // config-exempt: a half turn is π radians

/**
 * Where to tell pdf-lib to draw, so that content turns about its own centre.
 *
 * Takes the unrotated lower-left corner and the drawn size, and returns the lower-left
 * corner the rotation has moved it to. With no rotation it returns what it was given, which
 * is the property the tools rely on to use one code path for both cases.
 *
 * PDF measures a positive rotation anticlockwise (ISO 32000-1, 8.3.3), and so does pdf-lib's
 * `degrees`, so the matrix below is the standard anticlockwise one and needs no sign
 * correction. The preview negates instead, because CSS turns the other way.
 */
export function rotatedOrigin(
  origin: { readonly x: number; readonly y: number },
  size: ContentSize,
  rotationDegrees: number,
): { readonly x: number; readonly y: number } {
  if (rotationDegrees === 0) return origin;

  const radians = rotationDegrees * RADIANS_PER_DEGREE;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  // The corner relative to the centre, which is what the rotation is applied to.
  const dx = -size.widthPt / 2;
  const dy = -size.heightPt / 2;

  return {
    x: origin.x - dx + (dx * cos - dy * sin),
    y: origin.y - dy + (dx * sin + dy * cos),
  };
}

/**
 * Does a box of this size at this origin lie wholly outside the page?
 *
 * Not a refusal and not a clamp — a caller may legitimately place content so that it bleeds
 * off an edge, and FR-109's tiling deliberately runs a watermark past the margins. What this
 * answers is narrower: whether there is any point in drawing at all. A tool that skips a
 * wholly-outside placement writes no content stream operators for it, which on a 500-page
 * tiled watermark is the difference between a file that grew for a reason and one that grew
 * for nothing.
 */
export function liesOutside(
  origin: { readonly x: number; readonly y: number },
  size: ContentSize,
  box: PageBox,
): boolean {
  return (
    origin.x + size.widthPt <= box.x ||
    origin.y + size.heightPt <= box.y ||
    origin.x >= box.x + box.width ||
    origin.y >= box.y + box.height
  );
}
