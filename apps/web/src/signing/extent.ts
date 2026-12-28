/**
 * How large the signature will be, as a fraction of the page — FR-118.
 *
 * The overlay positioner draws its marker from an `OverlayExtent`, and the marker is only honest
 * if it is the size the tool will draw. The tool sizes an image "as large as fits the page" and
 * scales from there (`imageExtent` in the tools package), and sets text at the size asked for in
 * Times Italic; these are the same two rules, in fractions of the page the preview shows.
 *
 * They are repeated here rather than imported because the tools package is pdf-lib, and the page
 * bundle must not carry it (FR-501). The image rule is exact. The text rule is the browser's
 * measurement of a Times italic face, which is the font a reader draws the standard
 * Times-Italic with: close, and a preview rather than a promise.
 */

import type { OverlayExtent } from '@misterpdf/ui';

/** A page's size, in points. */
export interface PageSize {
  readonly widthPt: number;
  readonly heightPt: number;
}

/**
 * The height of a line of Times Italic, as a share of its size: its ascender less its descender
 * (683 and −217 per thousand, from the font's metrics), which is what pdf-lib's `heightAtSize`
 * reports and what the tool anchors. Measured from pdf-lib rather than remembered; `extent.test.ts`
 * pins the figure.
 */
const TIMES_ITALIC_HEIGHT = 0.9; // config-exempt: font metrics, Adobe Times-Italic AFM

const NOTHING: OverlayExtent = Object.freeze({ widthFraction: 0, heightFraction: 0 });

/** An image of this pixel size, as large as fits the page: the tool's `imageExtent`. */
export function imageExtentOn(
  image: { readonly width: number; readonly height: number },
  page: PageSize,
): OverlayExtent {
  if (!(image.width > 0) || !(image.height > 0) || !(page.widthPt > 0) || !(page.heightPt > 0)) {
    return NOTHING;
  }
  const fit = Math.min(page.widthPt / image.width, page.heightPt / image.height);
  return {
    widthFraction: (image.width * fit) / page.widthPt,
    heightFraction: (image.height * fit) / page.heightPt,
  };
}

/** A line of text, measured at its size, as a share of the page. */
export function textExtentOn(widthPt: number, fontSizePt: number, page: PageSize): OverlayExtent {
  if (!(page.widthPt > 0) || !(page.heightPt > 0)) return NOTHING;
  return {
    widthFraction: Math.max(0, widthPt) / page.widthPt,
    heightFraction: (fontSizePt * TIMES_ITALIC_HEIGHT) / page.heightPt,
  };
}
