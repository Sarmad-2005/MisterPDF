/**
 * Turning a drag on a page preview into a region — FR-122.
 *
 * The decisions in the region drawer, out of the component so they run under test: where a
 * pointer is on the page, which box two corners make, and whether a drag was a drag or a tap.
 *
 * Positions are fractions of the preview, which is the page as pdf.js shows it — the same frame
 * the tool renders in, so a box drawn here lands on the same pixels there (`raster/covers.ts`).
 * The pointer is measured from the top-left, as screens are; the box is returned from the
 * bottom-left, as `FractionalBox` and PDF are. The flip happens once, here.
 *
 * > FR-122, UI-04
 */

import type { FractionalBox } from '@misterpdf/core';

/** A point on the preview, as fractions from its top-left corner. */
export interface PreviewPoint {
  readonly x: number;
  readonly y: number;
}

/** Where an element is on screen, as `getBoundingClientRect` reports it. */
export interface ScreenRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Where a pointer is on the preview, clamped to it.
 *
 * Clamped because the pointer is captured, and a drag that runs off the edge of the page should
 * mark to the edge rather than produce a box the tool refuses as off the page.
 */
export function previewPointOf(client: { readonly x: number; readonly y: number }, rect: ScreenRect): PreviewPoint {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: clampUnit((client.x - rect.left) / rect.width),
    y: clampUnit((client.y - rect.top) / rect.height),
  };
}

/** The box two corners of a drag make, in either direction. */
export function boxBetween(from: PreviewPoint, to: PreviewPoint): FractionalBox {
  const left = Math.min(from.x, to.x);
  const right = Math.max(from.x, to.x);
  const top = Math.min(from.y, to.y);
  const bottom = Math.max(from.y, to.y);
  return {
    leftFraction: left,
    bottomFraction: 1 - bottom,
    widthFraction: right - left,
    heightFraction: bottom - top,
  };
}

/**
 * The smallest side a drawn box may have, as a fraction of the page.
 *
 * Below this a drag was a tap or a slip, and the box it would make covers less than a letter on
 * a phone-sized preview. Not a limit on what can be redacted — the tool takes any box with area,
 * and a programmatic caller can send one this small — only on what a stray touch adds.
 */
export const MIN_DRAWN_SIDE = 0.005;

/** Whether a drag made a box worth keeping. */
export function isDrawnBox(box: FractionalBox): boolean {
  return box.widthFraction >= MIN_DRAWN_SIDE && box.heightFraction >= MIN_DRAWN_SIDE;
}

/** CSS percentages for drawing a box over the preview, from its top-left. */
export function cssBoxOf(box: FractionalBox): {
  readonly left: string;
  readonly top: string;
  readonly width: string;
  readonly height: string;
} {
  // Rounded to a ten-thousandth of a percent: finer than any screen, and it keeps floating-point
  // residue such as 9.999999999999998 out of the style attribute.
  const percent = (fraction: number): string =>
    `${String(Math.round(fraction * PERCENT * PRECISION) / PRECISION)}%`;
  return {
    left: percent(box.leftFraction),
    top: percent(1 - box.bottomFraction - box.heightFraction),
    width: percent(box.widthFraction),
    height: percent(box.heightFraction),
  };
}

const PERCENT = 100; // config-exempt: a percentage is per hundred
const PRECISION = 10_000; // config-exempt: display rounding, not a setting
