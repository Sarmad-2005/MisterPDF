/**
 * Page thumbnails: the contract, and the state of a render in flight — FR-103 to FR-106,
 * FR-501, PR-12.
 *
 * Four tools show the user their pages and ask them to choose. Drawing a page is the one
 * thing in that sentence this package cannot do: rasterising a PDF needs a rendering engine,
 * an engine arrives as its own worker and its own chunk, and what a chunk is belongs to
 * whatever is doing the bundling.
 *
 * So the renderer arrives as a function, exactly as `useToolRun` takes a `createWorker`
 * factory rather than constructing a `Worker` (D-7). `apps/web` supplies one backed by a
 * real engine, loaded on interaction rather than on page load (FR-501); a test supplies one
 * that resolves immediately with whatever it wants on the screen. Neither this module nor
 * `PageSelector` names an engine, a canvas or a worker, and the 150KB first-load budget
 * (PR-03) is not spent on a route until somebody drops a file on it.
 *
 * ## Why the file is read a second time
 *
 * Intake keeps file *handles* and reads the bytes at the moment a run starts, because
 * documents are transferred to the tool worker rather than cloned and a transfer detaches
 * the sender's buffers (see `intake/read.ts`). Thumbnails need the bytes too, earlier, and
 * on the main thread's side of the fence. Holding one copy for both would mean either
 * copying 50MB to keep the selection alive — which is the PR-12 block the transfer exists to
 * avoid — or handing the tool a detached buffer and failing the run the user actually asked
 * for.
 *
 * So the file is read twice: once to draw it, once to process it. The second read comes from
 * the same handle the browser already has open and is the cheaper half of the two by a wide
 * margin. It is a deliberate cost, not an oversight.
 *
 * ## Who owns a thumbnail's memory
 *
 * The renderer does, and it releases everything it made when the request's signal aborts —
 * including after it has finished, which is the part worth being explicit about. Five hundred
 * rasterised pages is five hundred objects the browser is holding on the user's behalf, and
 * a grid that leaks them is a grid that kills a phone on the third file (HW-02). The hook
 * below aborts on every file change and on unmount, so completion followed by navigation
 * away still releases.
 */

import { createError, isToolError, type ToolError } from '@misterpdf/core';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { ReadableFile } from '../intake/accept.js';

/**
 * One page, drawn small enough to look at.
 *
 * `source` is whatever the platform will display — an object URL, a data URL, a blob URL.
 * This package does not care which, and saying so in the type is what keeps the choice with
 * the renderer that has to clean up after it.
 *
 * The dimensions come back rather than being assumed, because pages are not all the same
 * shape and a grid that assumes A4 portrait draws a landscape scan squashed. They are the
 * rendered pixel dimensions, so the aspect ratio is theirs rather than the source page's,
 * which is what the layout actually needs.
 */
export interface PageThumbnail {
  /** Zero-based, matching every other page index in the system. */
  readonly page: number;
  readonly source: string;
  readonly widthPx: number;
  readonly heightPx: number;
  /**
   * The page's own width in PDF points, before any scaling — FR-107 to FR-110.
   *
   * The pixel dimensions above say how large the picture is; these say how large the *page*
   * is, and the overlay positioner (FR-108 to FR-110) cannot draw a live preview without
   * them. Its offsets are in points, because a footer margin of half an inch is half an inch
   * whatever the paper, and turning a point offset into a position within the preview needs
   * the page's own measurements. Deriving them from the pixels is not possible: the scale
   * the renderer chose is not recoverable from the result.
   *
   * Reported by the renderer, which has them for free — it reads an unscaled viewport to
   * work out its scale factor in the first place.
   */
  readonly widthPt: number;
  readonly heightPt: number;
}

/** What a renderer is asked for. */
export interface ThumbnailRequest {
  readonly file: ReadableFile;
  /**
   * The longest edge of a thumbnail, in CSS pixels.
   *
   * A budget rather than a size: a page is scaled so its longer edge reaches this, whichever
   * edge that is, so portrait and landscape pages come back at comparable visual weight. It
   * arrives as configuration (INV-4) because the right number depends on the device the
   * grid is on, and DC-09 does not let it be a constant here.
   */
  readonly maxEdgePx: number;
  /**
   * How many pages there are, reported as soon as the document is open.
   *
   * Before any page is drawn, because that is when it is known and because the grid can show
   * the user a shape immediately — a count and a set of placeholders — rather than nothing
   * until the first page lands. On a 500-page document those are not the same moment.
   */
  readonly onCount: (pageCount: number) => void;
  /** One drawn page. Any order; the hook keys them and does not assume ascending. */
  readonly onPage: (thumbnail: PageThumbnail) => void;
  readonly signal: AbortSignal;
}

/**
 * Draw the pages of a document.
 *
 * Resolves when every page has been reported, rejects with a `ToolErrorException` carrying a
 * kind from the taxonomy, or rejects with the signal's reason on abort. A renderer that
 * threw something else would reach the user as an unrendered failure, which is the thing the
 * taxonomy exists to make impossible.
 */
export type RenderThumbnails = (request: ThumbnailRequest) => Promise<void>;

/** Where a render has got to. */
export interface ThumbnailState {
  /** `undefined` until the document is open and has said how many pages it has. */
  readonly pageCount: number | undefined;
  /** Keyed by page index, so a renderer may deliver in any order and the grid stays sorted. */
  readonly thumbnails: ReadonlyMap<number, PageThumbnail>;
  /** A kind from the taxonomy. The route renders it with `ErrorNotice`, like any other failure. */
  readonly failure: ToolError | undefined;
  /** True from the first byte read until the last page lands, or until it fails. */
  readonly drawing: boolean;
}

const NOTHING_DRAWN: ThumbnailState = Object.freeze({
  pageCount: undefined,
  thumbnails: new Map<number, PageThumbnail>(),
  failure: undefined,
  drawing: false,
});

export interface UsePageThumbnailsOptions {
  /** The chosen file, or `undefined` before one has been chosen. */
  readonly file: ReadableFile | undefined;
  readonly render: RenderThumbnails;
  readonly maxEdgePx: number;
}

/**
 * Draw a file's pages, and keep what has been drawn so far.
 *
 * Restarts from nothing whenever the file changes and aborts the render that was running:
 * the pages of the file the user has just replaced are not pages of the file they are
 * looking at, and a stale `onPage` landing afterwards would light up a thumbnail from the
 * wrong document.
 *
 * ## Why the state is one object
 *
 * Because `pageCount`, the thumbnails and the failure all change together and Preact batches
 * per-setter. Three pieces of state produce a frame where the count has arrived and the
 * placeholders have not, or — much worse — where a failure is shown beside the pages of the
 * document that failed. One object, one update, no intermediate frame that is a lie.
 */
export function usePageThumbnails(options: UsePageThumbnailsOptions): ThumbnailState {
  const { file, render, maxEdgePx } = options;
  const [state, setState] = useState<ThumbnailState>(NOTHING_DRAWN);

  // The render in flight, so that a file change can abort it. A ref rather than state: an
  // abort controller is not something the interface renders, and putting it in state would
  // re-render the grid for an event nobody can see.
  const running = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    running.current?.abort();

    if (file === undefined) {
      setState(NOTHING_DRAWN);
      return undefined;
    }

    const controller = new AbortController();
    running.current = controller;
    setState({ ...NOTHING_DRAWN, drawing: true });

    // Every callback below checks the signal before touching state. An abort rejects the
    // promise, but a renderer that has already queued an `onPage` can still call it, and the
    // React-style rule — never set state for a request you have abandoned — is the only
    // thing standing between that and a thumbnail from the previous document.
    void render({
      file,
      maxEdgePx,
      signal: controller.signal,
      onCount: (pageCount) => {
        if (controller.signal.aborted) return;
        setState((current) => ({ ...current, pageCount }));
      },
      onPage: (thumbnail) => {
        if (controller.signal.aborted) return;
        setState((current) => {
          const thumbnails = new Map(current.thumbnails);
          thumbnails.set(thumbnail.page, thumbnail);
          return { ...current, thumbnails };
        });
      },
    })
      .then(() => {
        if (controller.signal.aborted) return;
        setState((current) => ({ ...current, drawing: false }));
      })
      .catch((thrown: unknown) => {
        if (controller.signal.aborted) return;
        setState((current) => ({ ...current, drawing: false, failure: thumbnailFailureOf(thrown) }));
      });

    return () => {
      controller.abort();
    };
  }, [file, render, maxEdgePx]);

  return state;
}

/**
 * The kind behind a rejection.
 *
 * A renderer is contracted to reject with a `ToolErrorException`, and this is what happens
 * when one does not. `Internal` rather than a guess: the grid is not the place to invent a
 * corrective action for a failure nobody has classified, and FR-703 would rather count an
 * unclassified failure honestly than file it under something plausible.
 *
 * Read structurally rather than with `instanceof`. `ToolErrorException` crosses no boundary
 * here, but a renderer bundled into its own chunk may hold its own copy of the class, and an
 * `instanceof` that fails across chunk boundaries degrades every real failure to `Internal`
 * — which is precisely the regression this function exists to be the last resort for.
 * `isToolError` is `packages/core`'s own guard, so what counts as a `ToolError` is decided
 * in one place rather than by a shape check written here.
 *
 * Exported because it is the last thing standing between a renderer that misbehaves and a
 * user looking at an unrendered failure, and an untested last resort is one that quietly
 * stops working. The hook is the only caller.
 */
export function thumbnailFailureOf(thrown: unknown): ToolError {
  if (typeof thrown === 'object' && thrown !== null && 'error' in thrown) {
    const carried: unknown = thrown.error;
    if (isToolError(carried)) return carried;
  }
  return createError('Internal', {});
}
