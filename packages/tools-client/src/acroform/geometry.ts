/**
 * Where a box sits on a page, as fractions of what the reader shows — FR-118, FR-119.
 *
 * The inverse of `boxWithin` in `packages/core`. That function takes a `FractionalBox` and a page
 * and answers in points; this one takes a box in points and answers with the fractions, so a
 * form field's widget can be drawn over a thumbnail of any size and a signature can be fitted
 * into a signature field without either side of the boundary knowing the other's units.
 *
 * ## Measured against the crop box, like everything else that places onto a page
 *
 * The crop box is what a reader displays, and it is what `add-watermark`, `add-page-numbers` and
 * `add-header-footer` anchor against. A field whose position was reported against the media box
 * would sit in a different place on the preview from where the watermark tools would put
 * something at the same coordinates, on exactly the documents — scanned forms with a trimmed
 * margin — where people notice.
 *
 * Nothing is clamped. A widget can lie partly outside the crop box, and a preview that pulled it
 * inside would be showing a field where there is none.
 *
 * Pure arithmetic over numbers, so it is tested directly.
 */

import type { FractionalBox, PageBox } from '@misterpdf/core';

/**
 * A rectangle with its corners in either order, made into one with a positive width and height.
 *
 * ISO 32000-1 7.9.5 allows a rectangle's two corners in any order, and pdf-lib's
 * `getRectangle` reports `x2 - x1` without normalising — so a widget written right-to-left has a
 * negative width. Every consumer below wants the box the corners describe.
 */
export function normalisedBox(box: PageBox): PageBox {
  return {
    x: Math.min(box.x, box.x + box.width),
    y: Math.min(box.y, box.y + box.height),
    width: Math.abs(box.width),
    height: Math.abs(box.height),
  };
}

/**
 * `inner` as fractions of `outer`, origin at the lower left as PDF user space has it.
 *
 * An `outer` with no area has no fractions to give, and answers with zeros rather than with
 * infinities: a degenerate crop box is a damaged page, and a box of zeros is a widget the
 * preview does not draw rather than a `NaN` that breaks the layout around it.
 */
export function fractionsOf(outer: PageBox, inner: PageBox): FractionalBox {
  const page = normalisedBox(outer);
  const box = normalisedBox(inner);
  if (!(page.width > 0) || !(page.height > 0)) {
    return { leftFraction: 0, bottomFraction: 0, widthFraction: 0, heightFraction: 0 };
  }
  return {
    leftFraction: (box.x - page.x) / page.width,
    bottomFraction: (box.y - page.y) / page.height,
    widthFraction: box.width / page.width,
    heightFraction: box.height / page.height,
  };
}
