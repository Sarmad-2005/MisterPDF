/**
 * Drawing a PDF's pages as pictures — FR-208, and the rasterisation `ocr-engine.ts` names as
 * a capability of its own.
 *
 * A page is drawn as a reader shows it, whatever its pictures are stored as. That is what
 * lets OCR PDF read a scan whose picture the structure engine cannot decode — a fax (CCITT),
 * JBIG2, JPEG 2000, a palette, an inverted picture — without this package decoding any of
 * those formats itself: the engine that draws the page decodes them as part of drawing it.
 */

import { createError, type ToolError } from '@misterpdf/core';

import type { Engine, EngineCall, EngineOutcome } from './engine.js';

export interface PageDrawing {
  /** One-based. */
  readonly pageNumber: number;
  /** How many pixels an inch of the page becomes. */
  readonly dotsPerInch: number;
}

export interface RasterRequest {
  readonly document: Uint8Array;
  /** The pages to draw, each at its own resolution. At least one, each named once. */
  readonly pages: readonly PageDrawing[];
}

export interface PageImage extends PageDrawing {
  /** The page in 8-bit grey, as a PNG recording `dotsPerInch`. */
  readonly image: Uint8Array;
  readonly format: 'png';
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface PageRasterizer extends Engine {
  readonly capability: 'rasterize';
  /**
   * The requested pages, in the order requested, each drawn upright in its own space: the
   * page's `/Rotate` is set aside, because a text layer is laid over the page's picture, which
   * sits in that space. Annotations and form widgets are not drawn; they are not part of a
   * scan.
   *
   * A page whose picture would be larger than the adapter's limit fails the whole request as
   * `UnsupportedFormat` (`expands-beyond-limit`), before it is drawn: a tiny page claiming a
   * resolution of millions of dots per inch is how a small upload asks for gigabytes.
   */
  renderPages(request: RasterRequest, call: EngineCall): Promise<EngineOutcome<readonly PageImage[]>>;
}

/**
 * Why a request cannot be run, before any engine sees it, or `undefined` if it can. Shared by
 * every implementation, so the fake refuses what the real adapter refuses:
 *
 *   - no pages, or a page named twice, or a page number that is not a positive whole number:
 *     `InvalidInput` (`page-selection`);
 *   - a resolution that is not a positive whole number: `InvalidInput` (`numeric-value`).
 *
 * A resolution too high to draw is not refused here but by the byte limit, which is what
 * actually bounds it, and which a caller's user can act on.
 */
export function rasterRefusal(request: RasterRequest): ToolError | undefined {
  const numbers = request.pages.map((page) => page.pageNumber);
  if (numbers.length === 0 || new Set(numbers).size !== numbers.length || numbers.some((n) => !Number.isInteger(n) || n < 1)) {
    return createError('InvalidInput', { expectation: 'page-selection' });
  }
  if (request.pages.some(({ dotsPerInch }) => !Number.isInteger(dotsPerInch) || dotsPerInch < 1)) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  return undefined;
}
