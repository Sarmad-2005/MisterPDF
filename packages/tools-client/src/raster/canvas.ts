/**
 * The one place a page becomes pixels — FR-112, FR-113, PR-12, HW-02.
 *
 * Deliberately the smallest module in the batch, because it is the only one that cannot be
 * tested here: Node has no `OffscreenCanvas`, no 2D context and no image encoder, so nothing
 * in this file runs under vitest. Everything that has a decision in it — the resolution
 * arithmetic, the memory budget, the page loop, the progress reports, the error mapping —
 * lives in a module that does run, and this is left holding three statements and no branches.
 * That division is the whole design: an untestable file should be too boring to be wrong.
 *
 * ## Why `OffscreenCanvas` and not a `<canvas>`
 *
 * Because this runs inside a worker, where there is no document to create one in. The
 * thumbnail renderer in `apps/web` reached the opposite conclusion for the opposite reason —
 * it runs on the main thread, where a detached `<canvas>` is available and offscreen bought
 * nothing — and the note there records that `RenderParameters.canvas` is typed
 * `HTMLCanvasElement | null`, which is what makes this need a cast.
 *
 * The cast is on the context rather than the canvas, which is pdf.js's own sanctioned route:
 * `canvasContext` is documented as usable when `canvas` is null. An
 * `OffscreenCanvasRenderingContext2D` implements the same drawing surface as a
 * `CanvasRenderingContext2D` and differs in the type only.
 *
 * ## Why the canvas is created and dropped per page
 *
 * One reused canvas would be cheaper and is wrong, for the reason the thumbnail renderer
 * already records: pages are not all the same shape, and resizing a canvas between pages is
 * what leaves a strip of the previous page down the edge of a landscape one. Dropping it per
 * page is also what keeps HW-02 reachable — one bitmap is alive at a time, and a 300 DPI A4
 * bitmap is 35MB, so two of them alive is the difference that matters on a phone.
 */

import { createError, ToolErrorException } from '@misterpdf/core';

import type { PixelRect } from './covers.js';
import type { PageSizePx, RasterFormat } from './dpi.js';

/** The media type each format is encoded as. */
const MEDIA_TYPE: Readonly<Record<RasterFormat, string>> = Object.freeze({
  jpg: 'image/jpeg', // config-exempt: IANA media type, RFC 2046
  png: 'image/png', // config-exempt: IANA media type, RFC 2083
});

/**
 * As much of a pdf.js page as drawing needs.
 *
 * A structural type rather than pdf.js's `PDFPageProxy`, so that the orchestration module can
 * be driven by a stand-in in a test without the stand-in having to satisfy an interface with
 * forty members on it. The three members here are the three that are used.
 */
export interface DrawablePage {
  getViewport(parameters: { scale: number }): { readonly width: number; readonly height: number };
  render(parameters: {
    canvas: null;
    canvasContext: CanvasRenderingContext2D;
    viewport: unknown;
  }): { readonly promise: Promise<void> };
}

/**
 * Draw one page at a size and encode it.
 *
 * The seam. `rasterisePages` takes one of these and defaults to the implementation below, so
 * the page loop is exercised in Node against a stand-in while the real one is exercised in a
 * browser, where a canvas exists.
 *
 * `covers` are painted solid black over the drawn page before it is encoded — FR-122. Empty
 * for every tool but Redact. They are painted into the bitmap rather than drawn over the
 * finished image, because a rectangle laid over a picture still leaves the picture underneath
 * it, and the picture is what the redacted text now is.
 */
export type PageDrawer = (
  page: DrawablePage,
  size: PageSizePx,
  scale: number,
  format: RasterFormat,
  quality: number,
  covers: readonly PixelRect[],
) => Promise<Uint8Array>;

/** Draw a page onto an offscreen canvas and encode it. The real `PageDrawer`. */
export const drawPageToImage: PageDrawer = async (page, size, scale, format, quality, covers) => {
  if (typeof OffscreenCanvas === 'undefined') {
    // Not a document problem and not something the user can correct: the browser does not
    // have the surface this tool draws on. Reached only outside a browser, which in practice
    // means a test that forgot to pass a stand-in.
    throw new ToolErrorException(createError('Internal', {}));
  }

  const canvas = new OffscreenCanvas(size.widthPx, size.heightPx);
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new ToolErrorException(createError('Internal', {}));
  }

  // JPEG has no alpha, so an undrawn pixel encodes as black rather than as the white a reader
  // would have shown. Filling first is what makes the margins of a page white instead of a
  // black border, and it is cheaper than the alternative of compositing afterwards.
  if (format === 'jpg') {
    context.fillStyle = WHITE;
    context.fillRect(0, 0, size.widthPx, size.heightPx);
  }

  await page.render({
    canvas: null,
    // The cast pdf.js's own documentation sanctions: `canvasContext` is for the case where
    // the context must be used and `canvas` is null. An offscreen context draws identically
    // and differs in its type alone.
    canvasContext: context as unknown as CanvasRenderingContext2D,
    viewport: page.getViewport({ scale }),
  }).promise;

  // After the page and before the encoder, so the pixels under a cover never reach an encoded
  // byte. Opaque black at full alpha, on whole pixels — `covers.ts` has already rounded every
  // edge outward, so no edge is anti-aliased back into a partial pixel of the original.
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  context.fillStyle = BLACK;
  for (const cover of covers) {
    context.fillRect(cover.x, cover.y, cover.width, cover.height);
  }

  const blob = await canvas.convertToBlob({ type: MEDIA_TYPE[format], quality });
  const encoded = new Uint8Array(await blob.arrayBuffer());

  // Zero the canvas before letting it go. A 300 DPI A4 bitmap is 35MB and the collector is
  // under no obligation to take it before the next page allocates another one; shrinking it
  // to a pixel releases the backing store now rather than eventually (HW-02).
  canvas.width = 1;
  canvas.height = 1;

  return encoded;
};

/** The page behind the ink. */
const WHITE = '#ffffff'; // config-exempt: the colour of paper, not a setting

/** What a redaction is painted in. */
const BLACK = '#000000'; // config-exempt: the colour of a redaction, not a setting
