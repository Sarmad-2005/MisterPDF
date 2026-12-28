/**
 * One page, drawn large — FR-122.
 *
 * The thumbnail renderer draws every page at the grid's size, which is right for choosing pages
 * and wrong for marking what to redact on one: a 160-pixel picture of a bank statement shows
 * where the lines are and not what they say, and the user has to read the line to know whether
 * to remove it. So the page being marked is drawn on its own, at the width it is shown at times
 * the screen's pixel ratio, and only that page — a 300-page document costs one large render
 * per page the user actually looks at, not 300.
 *
 * The same engine, the same chunk and the same failure mapping as `render.ts`, whose canvas
 * and encoding helpers it shares.
 *
 * > FR-122, PR-03, FR-501, HW-02
 */

import { ToolErrorException } from '@misterpdf/core';
import { classifyRenderFailure } from '@misterpdf/tools-client';
import type { PageThumbnail, ReadableFile } from '@misterpdf/ui';

import { canvasOf, sourceOf } from './render.js';

export interface PageRequest {
  readonly file: ReadableFile;
  /** Zero-based. */
  readonly page: number;
  /** The width to draw at, in device pixels. */
  readonly widthPx: number;
  readonly signal: AbortSignal;
}

/** One drawn page, and how many the document has. */
export interface DrawnPage {
  readonly picture: PageThumbnail;
  readonly pageCount: number;
}

/**
 * Draw one page at a width. The caller owns the returned object URL and revokes it.
 *
 * Rejects with a `ToolErrorException` carrying a kind from the taxonomy, or with the signal's
 * reason on abort — the contract `RenderThumbnails` states, for the same reason.
 */
export async function renderPdfPage(request: PageRequest): Promise<DrawnPage> {
  const { file, page: index, widthPx, signal } = request;
  signal.throwIfAborted();

  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).href;

  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();

  let task: ReturnType<typeof pdfjs.getDocument> | undefined;
  try {
    task = pdfjs.getDocument({ data: bytes });
    const loading = task;
    signal.addEventListener('abort', () => void loading.destroy(), { once: true });
    const opened = await task.promise;
    signal.throwIfAborted();

    const page = await opened.getPage(index + 1);
    try {
      const unscaled = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: widthPx / unscaled.width });
      const width = Math.max(1, Math.round(viewport.width));
      const height = Math.max(1, Math.round(viewport.height));
      const canvas = canvasOf(width, height);
      await page.render({ canvas, viewport }).promise;
      const source = await sourceOf(canvas);
      if (signal.aborted) {
        URL.revokeObjectURL(source);
        signal.throwIfAborted();
      }
      return {
        picture: {
          page: index,
          source,
          widthPx: width,
          heightPx: height,
          widthPt: unscaled.width,
          heightPt: unscaled.height,
        },
        pageCount: opened.numPages,
      };
    } finally {
      page.cleanup();
    }
  } catch (thrown: unknown) {
    signal.throwIfAborted();
    if (thrown instanceof ToolErrorException) throw thrown;
    throw new ToolErrorException(classifyRenderFailure(thrown));
  } finally {
    await task?.destroy();
  }
}
