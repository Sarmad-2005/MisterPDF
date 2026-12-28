/**
 * One page, drawn — FR-103 to FR-106, PR-02, UI-07.
 *
 * The inside of a cell in either grid: the image once it has been drawn, a box holding its
 * space until then, and the page's number. It is a component rather than twenty lines repeated
 * in two places because the two grids ask different questions of the same picture — which
 * pages do you mean, and in what order do you want them — and the picture should not look or
 * behave differently depending on which is being asked.
 *
 * ## What it does not do
 *
 * It is not a button and it carries no interaction. Both grids wrap it in their own control,
 * because the accessible name of that control is the whole of UI-07 for a grid of pictures and
 * the two grids name theirs differently: one announces whether a page is chosen, the other
 * announces where it sits in the order.
 *
 * ## Why the box is there before the image is
 *
 * A 500-page document is drawn a page at a time, so most of the grid is empty for most of the
 * time it takes. Reserving each cell's space means filling one in does not move the page under
 * the user's finger, which is CLS under 0.1 (PR-02) and, on a touch screen, the difference
 * between choosing the page you pressed and choosing the one that slid into its place.
 */

import type { JSX } from 'preact';

import type { PageThumbnail } from './thumbnails.js';

export interface PageThumbProps {
  /** Zero-based. The number shown is this plus one, because users count from one. */
  readonly page: number;
  /** `undefined` until this page has been drawn. */
  readonly thumbnail: PageThumbnail | undefined;
}

export function PageThumb({ page, thumbnail }: PageThumbProps): JSX.Element {
  return (
    <>
      {thumbnail === undefined ? (
        <span class="mp-sheet__pending" aria-hidden="true" />
      ) : (
        <img
          class="mp-sheet__image"
          src={thumbnail.source}
          width={thumbnail.widthPx}
          height={thumbnail.heightPx}
          // The page's number is already in the enclosing control's accessible name, so a
          // screen reader announcing "image" five hundred times would be noise rather than
          // information.
          alt=""
          aria-hidden="true"
          decoding="async"
          // The attribute pair reserves the box before the image loads; the ratio keeps it
          // reserved correctly for a landscape page, which an assumed A4 box would squash.
          style={{ aspectRatio: `${thumbnail.widthPx} / ${thumbnail.heightPx}` }}
        />
      )}
      <span class="mp-sheet__number" aria-hidden="true">
        {page + 1}
      </span>
    </>
  );
}
