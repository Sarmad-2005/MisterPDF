/**
 * What the user marked, checked — FR-122.
 *
 * A region is a page and a box on it, as fractions of the page as shown (see
 * `raster/covers.ts`). Everything here refuses rather than repairs: a region that is off the
 * page, empty or not a number is a caller mistake (the interface cannot produce one), and a
 * redaction tool that quietly clamped or dropped a region would be removing something other
 * than what was asked for — which, for this tool, means leaving something in.
 *
 * > FR-122, FR-601, UI-10
 */

import { createError, type FractionalBox, type ToolError } from '@misterpdf/core';

/** One area to remove. */
export interface RedactionRegion {
  /** Zero-based. */
  readonly pageIndex: number;
  /** Fractions of the page as shown: the crop box, with the page's rotation applied. */
  readonly box: FractionalBox;
}

function inUnitRange(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

/** A box with area, entirely on the page. */
export function isOnPage(box: FractionalBox): boolean {
  return (
    inUnitRange(box.leftFraction) &&
    inUnitRange(box.bottomFraction) &&
    Number.isFinite(box.widthFraction) &&
    Number.isFinite(box.heightFraction) &&
    box.widthFraction > 0 &&
    box.heightFraction > 0 &&
    // A hair of tolerance for the sum, which floating point will not always land on exactly.
    box.leftFraction + box.widthFraction <= 1 + EDGE_TOLERANCE &&
    box.bottomFraction + box.heightFraction <= 1 + EDGE_TOLERANCE
  );
}

/** Floating-point slack on the far edges, a millionth of the page. */
const EDGE_TOLERANCE = 1e-6; // config-exempt: floating-point tolerance, not a setting

/**
 * Refuse the regions, or return `undefined`.
 *
 * Nothing marked is `position`: the user has not said where. A page the document has not got
 * is `page-selection`, the kind every other page tool uses for the same mistake.
 */
export function checkRegions(
  regions: readonly RedactionRegion[],
  pageCount: number,
): ToolError | undefined {
  if (regions.length === 0) return createError('InvalidInput', { expectation: 'position' });
  for (const region of regions) {
    if (
      !Number.isInteger(region.pageIndex) ||
      region.pageIndex < 0 ||
      region.pageIndex >= pageCount
    ) {
      return createError('InvalidInput', { expectation: 'page-selection' });
    }
    if (!isOnPage(region.box)) return createError('InvalidInput', { expectation: 'position' });
  }
  return undefined;
}

/** The regions grouped by page, pages ascending, each page's regions in the order given. */
export function regionsByPage(
  regions: readonly RedactionRegion[],
): ReadonlyMap<number, readonly FractionalBox[]> {
  const byPage = new Map<number, FractionalBox[]>();
  for (const region of [...regions].sort((a, b) => a.pageIndex - b.pageIndex)) {
    const boxes = byPage.get(region.pageIndex) ?? [];
    boxes.push(region.box);
    byPage.set(region.pageIndex, boxes);
  }
  return byPage;
}
