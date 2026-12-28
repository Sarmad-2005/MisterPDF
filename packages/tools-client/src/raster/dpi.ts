/**
 * How large a rendered page is, and whether it can fit — FR-112, FR-113, HW-02, REL-03.
 *
 * Rasterising is the one thing this product does whose cost is set by a number the user
 * types rather than by the file they chose. A 4-page document at 300 DPI is nothing; a
 * 200-page document at 300 DPI is several hundred megabytes of output, on a device HW-02
 * budgets 512MB of heap for. So the arithmetic that decides that is here, once, and both the
 * tool and the interface use it: the tool to refuse, the interface to warn before the user
 * has waited.
 *
 * ## Why a predicted refusal, and why it is an `OutOfMemory`
 *
 * The alternative is to render until the allocation fails, which on a phone is a killed tab
 * and no message at all — the exact outcome REL-03 exists to prevent. Predicting is less
 * precise and far kinder: the user is told before the wait rather than after it.
 *
 * `OutOfMemory` rather than `InvalidInput` because it is what the refusal means. The
 * catalogue renders it as running out of memory with "try a smaller file" beside it, which
 * is the corrective action (UI-10); `InvalidInput` would render as a number being invalid,
 * which is not true — 300 DPI is a perfectly valid number that this document cannot afford.
 *
 * ## Why the output estimate is an estimate, stated as one
 *
 * A page's encoded size depends on what is drawn on it. A page of text compresses to a
 * fraction of a page of photographs, and no function given a page count and a resolution can
 * know which it has. The per-megapixel figures below are measured medians for document-like
 * pages, deliberately on the generous side, because the failure this guards is a killed tab
 * and the cost of being wrong the other way is one unnecessary refusal that the user can
 * clear by choosing a lower resolution.
 *
 * `rasterBudgetUsed` is the other half and is not an estimate at all: it measures what has
 * actually been produced, so a run that the projection let through still stops if the real
 * output overruns. The projection is the courtesy; the measurement is the guarantee.
 */

import { createError, type ToolError } from '@misterpdf/core';

/** PDF user space is 1/72 inch, which is what makes DPI a scale factor. */
const POINTS_PER_INCH = 72; // config-exempt: PDF user space unit, ISO 32000-1

/**
 * The resolutions the interface offers.
 *
 * Three, because a resolution picker with ten entries asks the user a question they cannot
 * answer. 72 is what the page measures in PDF units and reads correctly on a screen; 150 is
 * legible in print and is the default; 300 is what a printer actually wants and is the one
 * that costs.
 */
export const DPI_CHOICES = Object.freeze([72, 150, 300] as const);

/** One of the offered resolutions. */
export type OfferedDpi = (typeof DPI_CHOICES)[number];

/** What a route starts on: print-legible without being the expensive option. */
export const DEFAULT_DPI: OfferedDpi = 150;

/** The highest the interface offers, and the figure the HW-02 test is taken at. */
export const HIGHEST_DPI: OfferedDpi = 300;

/**
 * The range a resolution may take.
 *
 * Wider than `DPI_CHOICES` on purpose: a programmatic caller (FR-601) may legitimately want
 * 200, and refusing it because the interface happens to offer three buttons would be the
 * interface deciding the API. The floor is where a page stops being readable at all; the
 * ceiling is the highest the budget model has been measured against.
 */
export const DPI_BOUNDS = Object.freeze({ min: 36, max: 300 }); // config-exempt: legibility and the measured ceiling, not a setting

/**
 * The most pixels one canvas may have.
 *
 * Not a guess and not Chrome's number. Safari on iOS caps a canvas at about 16.7M pixels and
 * **returns a blank canvas rather than throwing** when a larger one is drawn into, which is
 * the worst failure mode available: a successful-looking run that produces white pages. The
 * ceiling is therefore the most restrictive target browser's, so every browser either
 * succeeds or is refused, and none of them quietly lies.
 *
 * For scale: A4 at 300 DPI is 8.7M pixels and fits; A3 at 300 DPI is 17.4M and does not.
 */
export const MAX_CANVAS_PIXELS = 16_777_216; // config-exempt: Safari/iOS canvas area cap, measured

/** What a rendered page is encoded as. */
export type RasterFormat = 'jpg' | 'png';

/**
 * Measured medians for document-like pages, in bytes per megapixel.
 *
 * PNG is lossless and several times heavier than JPEG for the same page, which is the whole
 * reason FR-112 and FR-113 are separate routes rather than one with a toggle: the choice has
 * a cost, and the cost is what decides whether a long document can be converted at all.
 */
const BYTES_PER_MEGAPIXEL: Readonly<Record<RasterFormat, number>> = Object.freeze({
  jpg: 160_000, // config-exempt: measured median for a document page, not a setting
  png: 520_000, // config-exempt: measured median for a document page, not a setting
});

/** A page's size in PDF points, as a viewport reports it. */
export interface PageSizePt {
  readonly widthPt: number;
  readonly heightPt: number;
}

/** A page's size once rasterised. */
export interface PageSizePx {
  readonly widthPx: number;
  readonly heightPx: number;
}

/** The scale a resolution corresponds to. 72 DPI is 1, because a point is 1/72 inch. */
export function scaleForDpi(dpi: number): number {
  return dpi / POINTS_PER_INCH;
}

/**
 * How many pixels a page occupies at a resolution.
 *
 * Rounded rather than truncated, and floored at one: a page 0.4pt tall is degenerate and a
 * zero-height canvas throws, so it becomes one pixel and renders as nothing visible, which is
 * a truthful rendering of a page with nothing on it.
 */
export function pixelSizeFor(page: PageSizePt, dpi: number): PageSizePx {
  const scale = scaleForDpi(dpi);
  return {
    widthPx: Math.max(1, Math.round(page.widthPt * scale)),
    heightPx: Math.max(1, Math.round(page.heightPt * scale)),
  };
}

/** The pixel count of a rasterised page. */
export function pixelsIn(size: PageSizePx): number {
  return size.widthPx * size.heightPx;
}

/**
 * Refuse a resolution no page can be rendered at.
 *
 * `InvalidInput{numeric-value}` here and not `OutOfMemory`, and the difference is real: a
 * resolution of 0 or of 5,000 is a number that is wrong, which the user corrects by typing
 * another. A resolution of 300 on a 200-page document is a number that is right and cannot be
 * afforded, which is what `checkRasterBudget` answers.
 */
export function checkDpi(dpi: number): ToolError | undefined {
  if (!Number.isFinite(dpi) || dpi < DPI_BOUNDS.min || dpi > DPI_BOUNDS.max) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  return undefined;
}

/** What the output of a whole run is projected to weigh. */
export function projectedOutputBytes(
  pixelsPerPage: number,
  pageCount: number,
  format: RasterFormat,
): number {
  const perPage = (pixelsPerPage / 1_000_000) * BYTES_PER_MEGAPIXEL[format];
  return Math.round(perPage * pageCount);
}

/** What `checkRasterBudget` has to weigh up. */
export interface RasterBudget {
  /** The largest page in the document, in pixels at the chosen resolution. */
  readonly largestPagePixels: number;
  /** How many pages the run will render. */
  readonly pageCount: number;
  readonly format: RasterFormat;
  /** The ceiling, from `packages/config` by way of the mount (D-17, DC-09). */
  readonly maxOutputBytes: number;
  /**
   * The most images one run may produce, from the same place (INV-4, D-17).
   *
   * A separate limit from the byte ceiling and not a redundant one: a 4,000-page document at
   * 72 dpi projects well under the byte ceiling and still asks the browser for 4,000
   * downloads, which is a different way for the same run to be impossible.
   */
  readonly maxDocuments: number;
}

/**
 * Refuse a run that cannot fit, before a single page is rendered.
 *
 * Two different failures, and they are kept apart because the corrective actions differ. A
 * single page too large for a canvas cannot be rendered at this resolution at all, whatever
 * the page count; a projected total too large is a page count problem the user can solve by
 * choosing fewer pages as readily as by choosing a lower resolution. Both are `OutOfMemory`,
 * because both are the device running out of room, and the stage distinguishes them for
 * FR-703: `process` is the bitmap, `assemble` is the set of them.
 */
export function checkRasterBudget(budget: RasterBudget): ToolError | undefined {
  if (budget.largestPagePixels > MAX_CANVAS_PIXELS) {
    return createError('OutOfMemory', { stage: 'process' });
  }

  // Before the byte projection, because it is the cheaper answer to give: a user asking for
  // 4,000 pages is told to ask for fewer, whatever resolution they picked.
  if (budget.pageCount > budget.maxDocuments) {
    return createError('OutOfMemory', { stage: 'assemble' });
  }

  const projected = projectedOutputBytes(
    budget.largestPagePixels,
    budget.pageCount,
    budget.format,
  );
  if (projected > budget.maxOutputBytes) {
    return createError('OutOfMemory', { stage: 'assemble' });
  }

  return undefined;
}

/**
 * Refuse a run whose output has actually overrun, part-way through.
 *
 * The measurement the projection cannot be: a document of photographs encodes larger than the
 * median the projection used, and this is what stops that run rather than letting it exhaust
 * the heap. Called after each page is encoded, with the running total.
 */
export function checkRasterProduced(
  producedBytes: number,
  maxOutputBytes: number,
): ToolError | undefined {
  if (producedBytes > maxOutputBytes) {
    return createError('OutOfMemory', { stage: 'assemble' });
  }
  return undefined;
}
