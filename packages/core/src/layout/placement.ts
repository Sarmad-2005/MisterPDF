/**
 * Where something goes on a page — FR-107 to FR-110.
 *
 * Four tools in Batch B put something onto a page, and all four have to say *where*. Three
 * of them anchor a piece of content to one of nine points and nudge it from there; the
 * fourth takes a rectangle. Both vocabularies are here, in `packages/core`, for the reason
 * `PageRange` is: the interface tier and the tool tier both need them and neither may import
 * the other.
 *
 * ## Why this is not in `packages/ui`
 *
 * Because INV-1 would then be unsatisfiable. A tool module may import `packages/core` and
 * `packages/archive`, and nothing else — so an anchor type living in `packages/ui` would
 * have to be written out a second time in `packages/tools-client`, and a third time for the
 * preview to agree with the tool about what `'bottom-centre'` means. Two statements of one
 * table is two chances to disagree, and here the disagreement is silent: the preview shows
 * the watermark in the corner and the output puts it in the middle.
 *
 * `packages/core` is a leaf and stays one. Nothing below names a canvas, a document or an
 * engine; it is arithmetic over numbers, which is what both tiers actually share.
 *
 * ## Why the geometry is a function and not a method
 *
 * `anchoredOrigin` is called from inside a Web Worker by a tool and from the main thread by
 * a preview, against the same inputs, and the two must agree exactly or the preview is a
 * lie. A shared function is the only arrangement where that is a property of the code rather
 * than of two people's care.
 */

import { createError, type ToolError } from '../errors/create.js';

/**
 * The nine points content can be anchored to.
 *
 * Nine rather than a pair of fractions, because what a person is choosing is a corner, an
 * edge or the middle, and a grid of nine buttons is how that is chosen. A free `x`/`y`
 * fraction would admit 0.37, which no interface offers and no user wants, and would make
 * "centred at the bottom" a value you can miss by rounding.
 *
 * British spelling, matching `organise` in the category taxonomy and `normalise` throughout.
 * It is an identifier in a closed union, so it is never read by anybody.
 */
export const OVERLAY_ANCHORS = [
  'top-left',
  'top-centre',
  'top-right',
  'middle-left',
  'middle-centre',
  'middle-right',
  'bottom-left',
  'bottom-centre',
  'bottom-right',
] as const;

/** One of the nine points content is anchored to. */
export type OverlayAnchor = (typeof OVERLAY_ANCHORS)[number];

/**
 * Where content sits, and how it is drawn — FR-108, FR-109, FR-110.
 *
 * Plain data, which is required rather than tidy: this crosses a `postMessage` boundary as
 * part of a tool's options (DC-06) and has to serialise to a request body for the
 * server-side equivalent (FR-601). `PlainOptions` would reject it outright if it carried
 * anything else.
 *
 * ## The offsets are a translation, not a margin
 *
 * `offsetXPt` is positive to the right and `offsetYPt` positive upward, in PDF points, and
 * they mean the same thing whichever anchor they accompany. The alternative — an inset from
 * the anchored edge — reads better for a corner and has no meaning at all for
 * `middle-centre`, so it would be a rule with three exceptions. One coordinate system, no
 * exceptions, and a live preview is what makes the sign discoverable: the person drags and
 * watches, rather than reading a convention.
 *
 * A margin is therefore expressible and is what the page-number tool's defaults are: anchor
 * `bottom-centre` with `offsetYPt: 36` is half an inch up from the foot of the page.
 */
export interface OverlayPlacement {
  readonly anchor: OverlayAnchor;
  /** Points right of where the anchor alone would put it. */
  readonly offsetXPt: number;
  /** Points above where the anchor alone would put it. */
  readonly offsetYPt: number;
  /** 0 is invisible and 1 is solid. A watermark is usually somewhere near 0.2. */
  readonly opacity: number;
  /** Anticlockwise, as PDF user space measures it. Watermarks are conventionally 45. */
  readonly rotationDegrees: number;
  /** A multiplier on the content's natural size. 1 leaves it alone. */
  readonly scale: number;
}

/** A rectangle in PDF user space: the origin is the lower-left corner. */
export interface PageBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** How large the thing being placed is, before `scale` is applied. */
export interface ContentSize {
  readonly widthPt: number;
  readonly heightPt: number;
}

/** Bounds every placement is held to, named so a failure can say which one it broke. */
const PLACEMENT_BOUNDS = Object.freeze({
  opacity: Object.freeze({ min: 0, max: 1 }),
  // A full turn either way. Beyond that the value is the same rotation written confusingly,
  // and a caller that computed one has a bug worth telling them about (FR-601).
  rotationDegrees: Object.freeze({ min: -360, max: 360 }), // config-exempt: a turn is 360°, ISO 32000-1
  // The ceiling is not a round number: it is where a scaled watermark stops having any
  // relationship to the page it is on. The floor is above zero because scaling to nothing
  // draws nothing, and a tool whose action did nothing is a bug report.
  scale: Object.freeze({ min: 0.01, max: 20 }),
});

/**
 * How far along each axis an anchor sits: 0 is the left or bottom edge, 1 the right or top.
 *
 * Exported because the preview needs exactly this and must not derive it a second way.
 */
export function anchorFractionsOf(anchor: OverlayAnchor): {
  readonly x: number;
  readonly y: number;
} {
  const [vertical = 'middle', horizontal = 'centre'] = anchor.split('-');
  const x = horizontal === 'left' ? 0 : horizontal === 'right' ? 1 : 0.5;
  const y = vertical === 'bottom' ? 0 : vertical === 'top' ? 1 : 0.5;
  return { x, y };
}

/**
 * The lower-left corner at which to draw content of this size, in PDF user space.
 *
 * The anchor positions the content's *box* within the page's box, so `top-right` puts the
 * content's top-right corner at the page's top-right corner rather than putting its origin
 * there and letting it spill off the edge. That is the whole reason this takes a
 * `ContentSize`: anchoring a point is trivial and anchoring a box is what is actually
 * wanted.
 *
 * Nothing is clamped. Content can be placed off the page, deliberately: `offsetYPt: -40` on
 * a `bottom-centre` anchor is a reasonable thing for a caller to ask for while dragging, and
 * a silently clamped preview would stop agreeing with the output at exactly the moment the
 * person is looking at it. Where a bound belongs it is `checkOverlayPlacement`'s, which
 * refuses rather than corrects.
 */
export function anchoredOrigin(
  placement: OverlayPlacement,
  box: PageBox,
  content: ContentSize,
): { readonly x: number; readonly y: number } {
  const fractions = anchorFractionsOf(placement.anchor);
  const width = content.widthPt * placement.scale;
  const height = content.heightPt * placement.scale;

  return {
    x: box.x + fractions.x * (box.width - width) + placement.offsetXPt,
    y: box.y + fractions.y * (box.height - height) + placement.offsetYPt,
  };
}

/**
 * Refuse a placement no page can satisfy — FR-107 to FR-110.
 *
 * `InvalidInput{position}` for the geometry and `{numeric-value}` for the rest, which is the
 * distinction the rendered message turns on: "where you put it" and "the number you typed"
 * are different corrections (UI-10). Both kinds already exist; neither is invented here.
 *
 * On the web tier this fires for nobody — the controls cannot produce an opacity of 4. It is
 * here for the two FR-601 callers, who can produce one trivially and are better served by
 * `invalid_input` than by a document with an invisible watermark on it.
 */
export function checkOverlayPlacement(placement: OverlayPlacement): ToolError | undefined {
  if (!OVERLAY_ANCHORS.includes(placement.anchor)) {
    return createError('InvalidInput', { expectation: 'position' });
  }
  if (!Number.isFinite(placement.offsetXPt) || !Number.isFinite(placement.offsetYPt)) {
    return createError('InvalidInput', { expectation: 'position' });
  }
  if (!withinBounds(placement.opacity, PLACEMENT_BOUNDS.opacity)) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  if (!withinBounds(placement.rotationDegrees, PLACEMENT_BOUNDS.rotationDegrees)) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  if (!withinBounds(placement.scale, PLACEMENT_BOUNDS.scale)) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  return undefined;
}

function withinBounds(
  value: number,
  bounds: { readonly min: number; readonly max: number },
): boolean {
  return Number.isFinite(value) && value >= bounds.min && value <= bounds.max;
}

/**
 * A rectangle given as fractions of whatever page it is applied to — FR-107.
 *
 * Crop's vocabulary, and fractions rather than points for one reason that matters a great
 * deal: **a document's pages are not all the same size.** A crop box of "20pt in from each
 * edge of an A4 page", applied in absolute points to a document holding one A4 page and one
 * A3 drawing, crops the drawing to a corner of itself. The same box as fractions crops both
 * proportionally, which is what a person who drew one box over a preview of page 1 meant.
 *
 * The origin is the lower-left corner, matching PDF user space, so `bottomFraction` is a
 * distance up from the foot of the page rather than down from its head.
 */
export interface FractionalBox {
  readonly leftFraction: number;
  readonly bottomFraction: number;
  readonly widthFraction: number;
  readonly heightFraction: number;
}

/** The whole page, which is what a crop box starts as. */
export const WHOLE_PAGE: FractionalBox = Object.freeze({
  leftFraction: 0,
  bottomFraction: 0,
  widthFraction: 1,
  heightFraction: 1,
});

/**
 * The smallest fraction of a page a crop may leave.
 *
 * Not zero. A PDF crop box of zero width is a page readers disagree about — some render
 * nothing, some ignore the box and show the whole page, and ISO 32000-1 requires the
 * rectangle to be non-degenerate. Refusing is the only answer that is the same everywhere.
 */
const MINIMUM_FRACTION = 0.01; // config-exempt: a non-degenerate /CropBox, ISO 32000-1 14.11.2

/**
 * Refuse a crop box no page can satisfy — FR-107.
 *
 * Four ways to be wrong and one kind for all of them, which is `checkPageSelection`'s
 * reasoning applied here: "the box is off the edge of the page" and "the box has no width"
 * are answered by the same instruction, which is to draw it again (UI-10).
 */
export function checkFractionalBox(box: FractionalBox): ToolError | undefined {
  const values = [box.leftFraction, box.bottomFraction, box.widthFraction, box.heightFraction];
  if (!values.every((value) => Number.isFinite(value))) {
    return createError('InvalidInput', { expectation: 'position' });
  }
  if (box.widthFraction < MINIMUM_FRACTION || box.heightFraction < MINIMUM_FRACTION) {
    return createError('InvalidInput', { expectation: 'position' });
  }
  if (box.leftFraction < 0 || box.bottomFraction < 0) {
    return createError('InvalidInput', { expectation: 'position' });
  }
  if (
    box.leftFraction + box.widthFraction > 1 ||
    box.bottomFraction + box.heightFraction > 1
  ) {
    return createError('InvalidInput', { expectation: 'position' });
  }
  return undefined;
}

/**
 * The fractional box resolved against one real page.
 *
 * Applied to whatever box the page already has rather than to its media box, so cropping a
 * document twice narrows it twice instead of measuring the second crop against a page the
 * reader is no longer showing.
 */
export function boxWithin(outer: PageBox, fractions: FractionalBox): PageBox {
  return {
    x: outer.x + fractions.leftFraction * outer.width,
    y: outer.y + fractions.bottomFraction * outer.height,
    width: fractions.widthFraction * outer.width,
    height: fractions.heightFraction * outer.height,
  };
}
