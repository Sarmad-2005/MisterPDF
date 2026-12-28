/**
 * Where an image goes on a page — FR-111.
 *
 * Separated from the tool for the reason the overlay geometry was: it is arithmetic with
 * decisions in it, and arithmetic is testable against figures a reader can check by hand
 * where a tool is testable only against whatever pdf-lib currently returns.
 *
 * ## The three page sizes are two decisions, not three
 *
 * A4 and Letter are the same decision made twice — a fixed sheet the image is fitted into.
 * `fit` is the other one: the page takes the image's own shape, so nothing is letterboxed and
 * nothing is cropped. It matters more than it looks, because a phone photograph is 3:4 and
 * both standard sheets are roughly 1:1.41, so fitting one onto A4 leaves a white band down
 * two sides on every page. Offering `fit` is what makes "convert my camera roll" produce a
 * document rather than a contact sheet.
 *
 * ## Why an image is scaled up as readily as down
 *
 * A one-pixel image on an A4 page is absurd either way, and the alternative — never
 * upscaling — produces a page with a postage stamp in the middle of it for every small image,
 * which is worse and is harder to explain. Fitting means fitting. The resolution of the
 * result is the user's to judge from the image they chose.
 */

import { createError, type ToolError } from '@misterpdf/core';

/** An image's size in pixels, as the engine reports it once embedded. */
export interface ImageSizePx {
  readonly widthPx: number;
  readonly heightPx: number;
}

/** A page, in PDF points. */
export interface PageSizePt {
  readonly widthPt: number;
  readonly heightPt: number;
}

/** A box on a page, in PDF points, measured from the lower-left corner as PDF space is. */
export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The sheet sizes offered, in points.
 *
 * Two, because they are the two sheets in use: A4 everywhere ISO paper is used, and Letter in
 * North America. Both are given portrait and turned by the orientation, so the table states
 * each sheet once.
 */
const SHEETS = Object.freeze({
  // 210mm x 297mm at 72 units to the inch.
  a4: Object.freeze({ widthPt: 595.28, heightPt: 841.89 }), // config-exempt: ISO 216 paper size
  // 8.5in x 11in.
  letter: Object.freeze({ widthPt: 612, heightPt: 792 }), // config-exempt: ANSI A paper size
});

/** The page sizes a caller may ask for. */
export const PAGE_SIZES = Object.freeze(['a4', 'letter', 'fit'] as const);

/** One of them. */
export type PageSizeName = (typeof PAGE_SIZES)[number];

/** Which way round the sheet is. Ignored by `fit`, which takes the image's own shape. */
export const ORIENTATIONS = Object.freeze(['portrait', 'landscape'] as const);

/** One of them. */
export type Orientation = (typeof ORIENTATIONS)[number];

/**
 * The largest margin that still leaves a page to put something on.
 *
 * Expressed against the narrowest sheet rather than as a round number, because a margin that
 * leaves no content box is not a preference but an arithmetic impossibility, and the figure
 * where that happens is a property of the paper. Half of A4's width, less a point, is the
 * last margin that leaves anything at all.
 */
export const MARGIN_BOUNDS = Object.freeze({ min: 0, max: 280 }); // config-exempt: derived from the narrowest sheet, not a setting

/**
 * Refuse a margin no page can carry.
 *
 * `InvalidInput{numeric-value}`: the number is wrong and the correction is to type another
 * (UI-10). A negative margin would place the image off the sheet, and one past the bound
 * leaves a content box of zero or less, which is a blank document that looks like a
 * successful conversion — the failure worth refusing rather than producing.
 */
export function checkMargin(marginPt: number): ToolError | undefined {
  if (
    !Number.isFinite(marginPt) ||
    marginPt < MARGIN_BOUNDS.min ||
    marginPt > MARGIN_BOUNDS.max
  ) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  return undefined;
}

/**
 * The page one image is placed on.
 *
 * `fit` takes the image's pixels as points, which is to say it treats the image as being at 72
 * DPI. That is the only interpretation available: a JPEG carries no reliable physical size —
 * the JFIF density fields are optional and routinely wrong — so any other choice would be a
 * number invented on the user's behalf. The margin is added around it, so a fitted page with a
 * margin is larger than the image rather than cropping it.
 */
export function pageSizeFor(
  size: PageSizeName,
  orientation: Orientation,
  image: ImageSizePx,
  marginPt: number,
): PageSizePt {
  if (size === 'fit') {
    return {
      widthPt: Math.max(1, image.widthPx + marginPt * 2),
      heightPt: Math.max(1, image.heightPx + marginPt * 2),
    };
  }

  const sheet = SHEETS[size];
  return orientation === 'landscape'
    ? { widthPt: sheet.heightPt, heightPt: sheet.widthPt }
    : { widthPt: sheet.widthPt, heightPt: sheet.heightPt };
}

/**
 * Where the image sits on that page: fitted inside the margins, centred, aspect preserved.
 *
 * Centred rather than top-left because a page with uneven white space on two sides reads as a
 * mistake, and on `fit` pages the two are identical anyway.
 */
export function placementFor(
  page: PageSizePt,
  image: ImageSizePx,
  marginPt: number,
): Placement {
  const boxWidth = Math.max(0, page.widthPt - marginPt * 2);
  const boxHeight = Math.max(0, page.heightPt - marginPt * 2);

  // The smaller of the two ratios is the one that fits; the other would overflow the box on
  // its own axis. Guarded against a degenerate image, which would otherwise divide by zero
  // and place a NaN box that pdf-lib writes out as a broken page.
  const widthRatio = image.widthPx > 0 ? boxWidth / image.widthPx : 0;
  const heightRatio = image.heightPx > 0 ? boxHeight / image.heightPx : 0;
  const scale = Math.min(widthRatio, heightRatio);

  const width = image.widthPx * scale;
  const height = image.heightPx * scale;

  return {
    x: marginPt + (boxWidth - width) / 2,
    y: marginPt + (boxHeight - height) / 2,
    width,
    height,
  };
}
