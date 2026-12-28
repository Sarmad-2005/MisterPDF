/**
 * Drawing an image onto a page where a placement says — FR-109.
 *
 * The image half of `text.ts`, and the same five steps: embed, measure, anchor, correct for
 * pdf-lib's rotation origin, draw. One tool uses it today; it sits beside the text version
 * rather than inside the watermark tool because FR-118's signature stamp is the same
 * operation with a different name, and a second copy of the rotation correction is the thing
 * most worth not having.
 *
 * ## The base size is "as large as fits", not the image's pixel dimensions
 *
 * A PNG's natural size in points is its pixel count, which for a photograph is several times
 * the page. Taking it literally would make every image watermark overflow and make the size
 * control useless — the person would spend its whole range getting back to something that
 * fits.
 *
 * So the base extent is the image scaled to fit the page, preserving its aspect ratio, and
 * `placement.scale` is a fraction of that. A scale of 1 is the largest the image can be on
 * this page; 0.3 is a third of it. Measured per page, so a document of mixed page sizes gets
 * a proportionally sized watermark on each rather than one sized to the first page.
 */

import { degrees, type PDFDocument, type PDFImage, type PDFPage } from 'pdf-lib';
import {
  anchoredOrigin,
  createError,
  ToolErrorException,
  type ContentSize,
  type FormatId,
  type OverlayPlacement,
  type PageBox,
  type ToolContext,
} from '@misterpdf/core';

import { rotatedOrigin } from './geometry.js';

/**
 * Embed an image, or refuse with a kind from the taxonomy.
 *
 * The format decides which decoder is used, and it comes from content inspection rather than
 * from the file extension (FR-220), so a `.png` that is really a JPEG is embedded correctly.
 * A failure here is the image being damaged rather than anything of ours — intake already
 * established what it is — which is the same conclusion `classifyDocumentFailure` draws about
 * a PDF that sniffed correctly and would not parse.
 */
export async function embedOverlayImage(
  document: PDFDocument,
  bytes: Uint8Array,
  format: FormatId,
  ctx: ToolContext,
): Promise<PDFImage> {
  try {
    return format === 'png' ? await document.embedPng(bytes) : await document.embedJpg(bytes);
  } catch {
    ctx.signal.throwIfAborted();
    throw new ToolErrorException(createError('CorruptDocument', { stage: 'stream' }));
  }
}

/**
 * How large the image is before `placement.scale` is applied: as large as fits the box.
 *
 * Preserves the aspect ratio, which is the whole of it — a watermark stretched to the page's
 * proportions is a logo nobody recognises.
 */
export function imageExtent(image: PDFImage, box: PageBox): ContentSize {
  const fit = Math.min(box.width / image.width, box.height / image.height);
  return { widthPt: image.width * fit, heightPt: image.height * fit };
}

/** What `drawPlacedImage` needs to know. */
export interface PlacedImage {
  readonly image: PDFImage;
  readonly placement: OverlayPlacement;
  /** The box the anchor is measured against: a page, or one tile of one. */
  readonly box: PageBox;
  /**
   * The size before scaling, measured against the *page* rather than against `box`.
   *
   * Separate from `box` because tiling anchors within a cell while sizing against the page: a
   * watermark tiled four across should be a quarter of the page each, not a quarter of a
   * quarter. The caller measures once per page and passes the same extent for every tile.
   */
  readonly extent: ContentSize;
}

/**
 * Draw the image where the placement says.
 *
 * Returns the box it drew into, for the same reason `drawPlacedText` does: a caller that
 * needs to know where the content went should not work it out a second way.
 */
export function drawPlacedImage(page: PDFPage, placed: PlacedImage): PageBox {
  const { image, placement, box, extent } = placed;

  const scaled: ContentSize = {
    widthPt: extent.widthPt * placement.scale,
    heightPt: extent.heightPt * placement.scale,
  };

  const origin = anchoredOrigin(placement, box, extent);
  const turned = rotatedOrigin(origin, scaled, placement.rotationDegrees);

  page.drawImage(image, {
    x: turned.x,
    y: turned.y,
    width: scaled.widthPt,
    height: scaled.heightPt,
    opacity: placement.opacity,
    rotate: degrees(placement.rotationDegrees),
  });

  return { x: origin.x, y: origin.y, width: scaled.widthPt, height: scaled.heightPt };
}
