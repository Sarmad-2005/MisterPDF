/**
 * Drawing a document's pages with pdf.js — FR-103 to FR-106, FR-501, PR-03, PR-12, INV-6.
 *
 * The one implementation of `RenderThumbnails`, and it lives in `apps/web` for the same
 * reason the worker factories do: it names a bundler. pdf.js arrives with its own worker,
 * reached through a URL the bundler has to emit, and `packages/ui` has never heard of a
 * chunk. Keeping it here means the grid, the selection arithmetic and the four islands are
 * all testable and engine-free, and the engine is one file nobody has to mock.
 *
 * ## FR-501 and PR-03: nothing is downloaded until a file is dropped
 *
 * The import is dynamic and inside the function. pdf.js is the largest thing on any of these
 * four routes, PR-03 budgets 150KB for the first load, and a static import at the top of this
 * module would put the engine in the island's own chunk — downloaded on page load, on every
 * visit, including the ones that bounce. `await import()` puts it in a chunk of its own that
 * is fetched on the first call, which happens when the user has chosen a file and therefore
 * has a reason to wait.
 *
 * The same reasoning as the tool workers, arrived at from the opposite direction: they get
 * their engine late because the `new Worker(new URL(...))` boundary forces it, and this gets
 * its engine late because it asked to.
 *
 * ## PR-12: why this does not block the main thread
 *
 * pdf.js parses and decodes in its own worker. What is left on the main thread is one page's
 * rasterisation and one blob encode, and both are per page rather than per document — so a
 * 500-page file is 500 short tasks with an await between each, rather than one long one.
 * That is the whole of the protection and it is why the loop below is a loop.
 *
 * An `OffscreenCanvas` was tried and dropped. pdf.js's `RenderParameters.canvas` is typed
 * `HTMLCanvasElement | null`, so using one means passing `canvas: null` with a cast context
 * and relying on behaviour the types do not promise — and it would buy nothing, because the
 * rasterisation happens on whichever thread calls `render` either way. A detached
 * `<canvas>` is never in the document, so it costs no layout, which was the only thing
 * offscreen would have saved.
 *
 * ## INV-6: the file does not leave the device
 *
 * pdf.js is given bytes, in memory, from a file the user chose, and is configured with no
 * URL of any kind — no `cMapUrl`, no `standardFontDataUrl`, no range source — so the only
 * thing it fetches is the worker this module points it at. The `isEvalSupported` guard that
 * earlier versions needed is gone from pdf.js 6 because the renderer no longer evaluates
 * document-supplied code at all. Nothing here writes to storage, logs a file name, or
 * constructs a request.
 */

import { createError, ToolErrorException, type ToolError } from '@misterpdf/core';
import type { PageThumbnail, ThumbnailRequest } from '@misterpdf/ui';

/**
 * What one page is encoded as.
 *
 * PNG, because a thumbnail of a text page is mostly flat white and JPEG's ringing around
 * glyphs is exactly the artefact that makes a small page hard to read. The quality argument
 * is ignored for PNG, which is why there is none.
 */
const THUMBNAIL_TYPE = 'image/png'; // config-exempt: IANA media type, RFC 2083

/**
 * Turn whatever pdf.js threw into a kind from the taxonomy — UI-10, FR-703.
 *
 * Unlike pdf-lib, pdf.js is published as modern JavaScript and its error classes survive
 * `instanceof` — but only against the copy in the chunk that threw, and this module and that
 * chunk are not the same one. So the discriminator is `name`, which pdf.js sets explicitly on
 * each of its exceptions and which crosses a chunk boundary intact.
 *
 * Note what is *not* read: `message`. pdf.js interpolates document detail into its messages
 * the way pdf-lib does, and a classifier that matched on them would be one careless
 * `detail: { message }` away from putting document content in an error (SEC-11, FR-720).
 * Matching on a name that the library controls and the taxonomy maps keeps it structural.
 *
 * Exported for its own tests. The component around it cannot be tested — no DOM renderer is
 * installed — so pulling the one part with a decision in it out into a function is what makes
 * that decision testable at all, which is the convention `optionsFrom` already follows in the
 * split island. It is also the half most likely to rot: a pdf.js upgrade that renames an
 * exception degrades every real failure to `Internal`, and that is a regression that ships.
 */
export function classifyRenderFailure(thrown: unknown): ToolError {
  if (thrown instanceof RangeError) {
    return createError('OutOfMemory', { stage: 'process' });
  }

  if (thrown instanceof Error) {
    switch (thrown.name) {
      // The document is encrypted and we have no password for it (FR-117, LEG-04).
      case 'PasswordException':
        return createError('PasswordRequired', {});
      // Not a PDF, or a PDF whose structure pdf.js will not accept. Intake established the
      // format by content inspection (FR-220), so reaching here means damage rather than the
      // wrong kind of file — the same conclusion `classifyDocumentFailure` draws.
      case 'InvalidPDFException':
        return createError('CorruptDocument', { stage: 'cross-reference-table' });
      // A document that references bytes that are not there.
      case 'MissingPDFException':
      case 'UnexpectedResponseException':
        return createError('CorruptDocument', { stage: 'cross-reference-table' });
      default:
        break;
    }
  }

  return createError('Internal', {});
}

/**
 * A canvas to draw one page on, never added to the document.
 *
 * Created per page and dropped with it. One reused canvas would be cheaper and is wrong:
 * pages are not all the same shape, and resizing a canvas between pages is what leaves a
 * strip of the previous page down the edge of a landscape one.
 */
function canvasOf(widthPx: number, heightPx: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  return canvas;
}

/** The drawn page as something an `<img>` will take. */
async function sourceOf(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result === null) {
        // No encoder. Not a document problem and not something the user can correct, which
        // is what `Internal` means.
        reject(new ToolErrorException(createError('Internal', {})));
        return;
      }
      resolve(result);
    }, THUMBNAIL_TYPE);
  });

  return URL.createObjectURL(blob);
}

/**
 * Draw every page of a document.
 *
 * Satisfies `RenderThumbnails`. Written as a named function rather than an arrow so that the
 * islands can pass it by reference and keep `usePageThumbnails`'s dependency array stable: a
 * renderer that is a new closure on every render restarts the whole document on every
 * keystroke elsewhere on the page.
 */
export async function renderPdfThumbnails(request: ThumbnailRequest): Promise<void> {
  const { file, maxEdgePx, onCount, onPage, signal } = request;

  // Everything this call creates, released together when the signal aborts — including
  // after the render has finished, which is the case that matters: the user navigates away
  // from a 500-page document and the browser is holding 500 bitmaps until something says
  // otherwise. See the ownership note in `packages/ui/src/pages/thumbnails.ts`.
  const created: string[] = [];
  const release = (): void => {
    for (const url of created) URL.revokeObjectURL(url);
    created.length = 0;
  };
  signal.addEventListener('abort', release, { once: true });

  signal.throwIfAborted();

  // The engine, fetched now rather than at page load (FR-501). The modern build rather than
  // the legacy one: every browser POR-01 names supports it, and the legacy build is larger.
  const pdfjs = await import('pdfjs-dist');
  // The worker URL, emitted as its own chunk by the bundler. This is the line that cannot
  // live in `packages/ui`.
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).href;

  signal.throwIfAborted();

  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();

  // The loading task rather than the document, because `destroy` is on the task and it is
  // what tears down pdf.js's worker as well. Declared out here so the `finally` can reach it
  // however the body left.
  let task: ReturnType<typeof pdfjs.getDocument> | undefined;
  try {
    task = pdfjs.getDocument({ data: bytes });
    // An abort while the document is opening stops the parse, rather than leaving it running
    // behind a promise nobody is waiting on.
    const loading = task;
    signal.addEventListener('abort', () => void loading.destroy(), { once: true });
    const opened = await task.promise;

    signal.throwIfAborted();
    const pageCount = opened.numPages;
    onCount(pageCount);

    for (let index = 0; index < pageCount; index += 1) {
      signal.throwIfAborted();

      const page = await opened.getPage(index + 1);
      try {
        const unscaled = page.getViewport({ scale: 1 });
        // The longer edge reaches the budget, whichever edge that is, so a landscape page
        // and a portrait page come back at comparable visual weight.
        const scale = maxEdgePx / Math.max(unscaled.width, unscaled.height);
        const viewport = page.getViewport({ scale });
        const widthPx = Math.max(1, Math.round(viewport.width));
        const heightPx = Math.max(1, Math.round(viewport.height));

        const canvas = canvasOf(widthPx, heightPx);
        await page.render({ canvas, viewport }).promise;

        const url = await sourceOf(canvas);
        created.push(url);

        if (signal.aborted) {
          // Drawn just as the user replaced the file. Release what was made rather than
          // reporting a page of a document nobody is looking at any more.
          release();
          signal.throwIfAborted();
        }

        const thumbnail: PageThumbnail = {
          page: index,
          source: url,
          widthPx,
          heightPx,
          // The page's own size, which the unscaled viewport above already holds. The
          // overlay preview (FR-108 to FR-110) positions a point offset within the picture
          // and cannot do it from the pixels alone, because the scale is not recoverable
          // from the result.
          widthPt: unscaled.width,
          heightPt: unscaled.height,
        };
        onPage(thumbnail);
      } finally {
        // pdf.js holds per-page structures until told otherwise, and 500 of them is the
        // HW-02 budget. Released as soon as the page is drawn.
        page.cleanup();
      }
    }
  } catch (thrown: unknown) {
    release();
    signal.throwIfAborted();
    if (thrown instanceof ToolErrorException) throw thrown;
    throw new ToolErrorException(classifyRenderFailure(thrown));
  } finally {
    // Releases the parsed document and the pdf.js worker with it. Without this, every file
    // the user drops leaves a worker behind, which on a phone is the third file failing for
    // no reason the user can see (HW-02).
    await task?.destroy();
  }
}
