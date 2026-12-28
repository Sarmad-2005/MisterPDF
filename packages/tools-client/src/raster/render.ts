/**
 * Rendering a document's pages, one at a time — FR-112, FR-113, PR-12, HW-02, REL-03.
 *
 * The shared half of PDF to JPG and PDF to PNG. Both tools are this function plus a format, a
 * file extension and a registry entry, which is why it is written once.
 *
 * ## One page alive at a time, and what that actually requires
 *
 * Four things, and leaving out any one of them costs the budget:
 *
 *   - The bitmap is created and released inside `drawPageToImage`, per page.
 *   - `page.cleanup()` runs in a `finally`, because pdf.js holds per-page structures until
 *     told otherwise and 200 of them is the budget on its own.
 *   - The loading task is destroyed in a `finally`, which releases the parsed document.
 *   - The encoded output is handed out through `onPage` as it is produced rather than
 *     collected here, so this function's own retention is one page deep.
 *
 * What it cannot do is bound what the *caller* retains, and that is the honest limit of the
 * arrangement: `ToolOutput` carries every document a tool produces, so the tool holds all of
 * them before it returns. That is why the budget check exists and why it is checked twice —
 * once as a projection before any work, and again against the real total as pages arrive.
 *
 * ## Why every selected page is measured before any is drawn
 *
 * To refuse before the wait rather than during it. `getPage` parses a page dictionary and is
 * cheap next to rasterising one, so measuring all of them up front costs a fraction of a
 * second on a 200-page document and buys a refusal that arrives immediately. Measuring only
 * the first page would be cheaper and would be wrong on any document that mixes page sizes —
 * which is the case the Batch B suites all test, because it is common.
 *
 * ## Why pdf.js is imported dynamically
 *
 * The same reason the thumbnail renderer does it: pdf.js is the largest thing in any of these
 * bundles, and a static import puts it in the worker chunk whether or not the run needs it.
 * Here it also keeps the three raster workers sharing one copy of the engine.
 */

import {
  createError,
  ToolErrorException,
  type FractionalBox,
  type ToolContext,
  type ToolError,
} from '@misterpdf/core';

import { drawPageToImage, type DrawablePage, type PageDrawer } from './canvas.js';
import { coverRectsFor } from './covers.js';
import { classifyRenderFailure } from './errors.js';
import {
  checkRasterBudget,
  checkRasterProduced,
  pixelSizeFor,
  pixelsIn,
  scaleForDpi,
  type PageSizePx,
  type RasterFormat,
} from './dpi.js';

/** What one run renders. */
export interface RasterRequest {
  /** The document, as bytes. */
  readonly bytes: Uint8Array;
  /**
   * Which pages to render: every page, or a zero-based selection.
   *
   * `'all'` is resolved here rather than by the caller because only the opened document knows
   * how many pages it has, and the alternative was for every tool to open it twice.
   */
  readonly pages: 'all' | readonly number[];
  readonly dpi: number;
  readonly format: RasterFormat;
  /** JPEG quality, 0 to 1. Ignored for PNG, which is lossless. */
  readonly quality: number;
  /** The output ceiling, from `packages/config` by way of the mount (D-17, DC-09). */
  readonly maxOutputBytes: number;
  /** The most images one run may produce, from `packages/config` (INV-4, D-17). */
  readonly maxDocuments: number;
  /**
   * Regions to paint out, by zero-based page index — FR-122.
   *
   * Absent for every tool but Redact, and a page the map does not name is drawn untouched.
   * Fractions of the page as pdf.js shows it; see `covers.ts`.
   */
  readonly covers?: ReadonlyMap<number, readonly FractionalBox[]>;
}

/** One page, rendered. */
export interface RasterisedPage {
  /** The page's index in the document, zero-based — not its position in the run. */
  readonly index: number;
  readonly bytes: Uint8Array;
  readonly size: PageSizePx;
  /**
   * How many pages the whole document has — not how many were selected.
   *
   * Here because the caller names the file after the page and has to pad the ordinal, and the
   * width of the pad is a property of the document rather than of the selection: page 9 of 12
   * is `09` whether the user asked for one page or all twelve.
   */
  readonly pageCount: number;
}

/**
 * As much of pdf.js's document as this needs.
 *
 * Structural, for the same reason `DrawablePage` is: a test drives the loop with a stand-in,
 * and a stand-in should not have to implement an interface it does not use.
 */
interface RasterDocument {
  readonly numPages: number;
  getPage(oneBased: number): Promise<DrawablePage & { cleanup(): void }>;
  destroy(): Promise<void>;
}

/** How a document is opened. The second seam, for the same reason as the first. */
export type DocumentOpener = (bytes: Uint8Array) => Promise<RasterDocument>;

/**
 * Open a document with pdf.js. The real `DocumentOpener`.
 *
 * Each page is adapted into a `DrawablePage` rather than handed over as pdf.js's own
 * `PDFPageProxy`. The alternative was to widen the structural type until the proxy satisfied
 * it, which does not work: `RenderParameters.viewport` is pdf.js's `PageViewport` class and
 * nothing written here is assignable to it. One cast at the boundary, where it is visible, is
 * better than a structural type contorted to accept a class it cannot name — and the adapter
 * is what lets a test drive the loop with three methods instead of forty.
 */
export const openWithPdfJs: DocumentOpener = async (bytes) => {
  const pdfjs = await import('pdfjs-dist');
  // No URL of any kind is configured — no `cMapUrl`, no range source — so the only thing the
  // engine can reach is what it was handed (INV-6, FR-100). The bytes are copied because
  // pdf.js takes ownership of the buffer it is given and the caller still owns its input.
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    // Required, not a preference. pdf.js's font loader reads `globalThis.document`, which a
    // worker does not have: with font faces enabled it calls `insertRule` on `undefined` for
    // an embedded font, and `unreachable()` for a substituted one. Either throws on any
    // document carrying text. Disabled, both paths return null and the glyphs are drawn
    // through the canvas instead, which is what an image export wants anyway.
    disableFontFace: true,
    // Follows from the line above: a substituted system font is loaded through the same
    // `FontFace` API that is not there. A non-embedded standard font renders in the
    // fallback face pdf.js picks, positioned by the widths in the document.
    useSystemFonts: false,
  });
  const opened = await task.promise;
  return {
    numPages: opened.numPages,
    getPage: async (oneBased) => {
      const page = await opened.getPage(oneBased);
      type PdfJsRenderParameters = Parameters<typeof page.render>[0];
      return {
        getViewport: (parameters) => page.getViewport(parameters),
        render: (parameters) => page.render(parameters as unknown as PdfJsRenderParameters),
        cleanup: () => page.cleanup(),
      };
    },
    destroy: () => task.destroy(),
  };
};

/** The two seams a test replaces. Defaulted, so a tool passes none of them. */
export interface RasterEngine {
  readonly open?: DocumentOpener;
  readonly draw?: PageDrawer;
}

/** A page index the document has not got. */
function pageOutOfRange(): ToolError {
  return createError('InvalidInput', { expectation: 'page-selection' });
}

/**
 * Render the selected pages, reporting each as it is finished.
 *
 * `onPage` is called once per page in the order the pages were selected. It is a callback
 * rather than a returned array so that this function's own retention stays one page deep —
 * what the caller does with them is the caller's budget, and `maxOutputBytes` is what bounds
 * it.
 */
export async function rasterisePages(
  request: RasterRequest,
  ctx: ToolContext,
  onPage: (page: RasterisedPage) => void,
  engine: RasterEngine = {},
): Promise<void> {
  const open = engine.open ?? openWithPdfJs;
  const draw = engine.draw ?? drawPageToImage;
  const scale = scaleForDpi(request.dpi);

  ctx.onProgress({ determinacy: 'indeterminate', stage: 'load' });

  let document: RasterDocument | undefined;
  try {
    document = await open(request.bytes);
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    // Rebuilt rather than rethrown: `packages/tools-client` permits exactly one throw form,
    // `new ToolErrorException(...)`, so that a tool cannot invent an unclassified failure.
    // The error it carries is the one already classified, so nothing is lost.
    throw new ToolErrorException(
      thrown instanceof ToolErrorException ? thrown.error : classifyRenderFailure(thrown),
    );
  }

  try {
    ctx.signal.throwIfAborted();

    const selected =
      request.pages === 'all'
        ? Array.from({ length: document.numPages }, (_unused, index) => index)
        : request.pages;

    if (selected.length === 0) {
      // A document with no pages, or a caller that selected none. Either way there is nothing
      // to render, and a run that produced no documents and reported success would look to
      // the user exactly like one that lost their file.
      throw new ToolErrorException(pageOutOfRange());
    }

    for (const index of selected) {
      if (index < 0 || index >= document.numPages) {
        throw new ToolErrorException(pageOutOfRange());
      }
    }

    // Every selected page measured before any is drawn — see the heading for why all of them
    // rather than the first. The largest is what the budget is decided against, because it is
    // the one that has to fit in a canvas.
    let largestPagePixels = 0;
    for (const index of selected) {
      ctx.signal.throwIfAborted();
      const page = await document.getPage(index + 1);
      try {
        const viewport = page.getViewport({ scale });
        const size = pixelSizeFor(
          { widthPt: viewport.width / scale, heightPt: viewport.height / scale },
          request.dpi,
        );
        largestPagePixels = Math.max(largestPagePixels, pixelsIn(size));
      } finally {
        page.cleanup();
      }
    }

    const unaffordable = checkRasterBudget({
      largestPagePixels,
      pageCount: selected.length,
      maxDocuments: request.maxDocuments,
      format: request.format,
      maxOutputBytes: request.maxOutputBytes,
    });
    if (unaffordable !== undefined) throw new ToolErrorException(unaffordable);

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: selected.length,
    });

    let producedBytes = 0;
    for (const [position, index] of selected.entries()) {
      ctx.signal.throwIfAborted();

      const page = await document.getPage(index + 1);
      let encoded: Uint8Array;
      try {
        const viewport = page.getViewport({ scale });
        const size = pixelSizeFor(
          { widthPt: viewport.width / scale, heightPt: viewport.height / scale },
          request.dpi,
        );
        const covers = coverRectsFor(request.covers?.get(index) ?? [], size);
        encoded = await draw(page, size, scale, request.format, request.quality, covers);

        producedBytes += encoded.length;
        // The measurement the projection could not be. A document of photographs encodes
        // larger than the median the projection assumed, and this is what stops that run
        // rather than letting it exhaust the heap.
        const overrun = checkRasterProduced(producedBytes, request.maxOutputBytes);
        if (overrun !== undefined) throw new ToolErrorException(overrun);

        onPage({ index, bytes: encoded, size, pageCount: document.numPages });
      } finally {
        // pdf.js holds per-page structures until told otherwise. Released as soon as the page
        // is drawn, whether it was drawn successfully or not.
        page.cleanup();
      }

      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: position + 1,
        total: selected.length,
      });
    }
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    // Rebuilt rather than rethrown: `packages/tools-client` permits exactly one throw form,
    // `new ToolErrorException(...)`, so that a tool cannot invent an unclassified failure.
    // The error it carries is the one already classified, so nothing is lost.
    throw new ToolErrorException(
      thrown instanceof ToolErrorException ? thrown.error : classifyRenderFailure(thrown),
    );
  } finally {
    // Releases the parsed document and pdf.js's own worker with it. Without this, every run
    // leaves one behind, which on a phone is the third conversion failing for no reason the
    // user can see (HW-02).
    await document.destroy().catch(() => undefined);
  }
}
