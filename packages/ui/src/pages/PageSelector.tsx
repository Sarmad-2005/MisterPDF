/**
 * The page grid — FR-103, FR-104, FR-105, FR-106, UI-02, UI-07.
 *
 * Thumbnails of a document's pages, which the user chooses among. Four tools in Batch A need
 * exactly this and nothing about it is specific to any of them: remove, extract and rotate
 * ask which pages, organize asks in which order, and all four ask it of the same grid.
 *
 * ## What is here, and what deliberately is not
 *
 * The grid is a shell. The selection arithmetic is `selection.ts`, the render lifecycle is
 * `thumbnails.ts`, and the engine is a function somebody passed in — because this project
 * installs no DOM renderer, so a component is the one thing in the system that cannot be
 * tested, and the correct amount of untested logic is as close to none as the framework
 * allows. What is left here is markup, three event handlers that each forward to one tested
 * function, and the one piece of layout reasoning worth having: the aspect ratio comes from
 * the rendered page rather than being assumed, because a landscape scan in an A4-shaped box
 * is a squashed page and a grid full of them is unusable.
 *
 * ## Keyboard and screen readers
 *
 * UI-07 is WCAG 2.1 AA, and a grid of clickable pictures is the classic way to fail it. Each
 * page is a real `<button>` with `aria-pressed`, inside a list, so the whole grid is reachable
 * by Tab and each page announces whether it is chosen. Shift-click has a keyboard equivalent
 * for free — Shift+Enter and Shift+Space carry `shiftKey` on the resulting event — and the
 * three bulk controls are buttons like any other.
 *
 * The thumbnail image is `alt=""` and `aria-hidden`: it is a picture of the page, the page's
 * number is already in the button's accessible name, and a screen reader announcing "image"
 * five hundred times is noise rather than information.
 *
 * ## Why every page renders before its thumbnail arrives
 *
 * A 500-page document takes a long time to draw and the count is known almost immediately
 * (see `onCount`). So the grid renders a numbered placeholder per page as soon as the count
 * lands and fills each one in as it is drawn. The user can select pages they cannot see yet,
 * which sounds wrong and is right: they know their own document, and the alternative is a
 * blank screen with a spinner on it for half a minute.
 */

import type { StringId } from '@misterpdf/core';
import type { JSX } from 'preact';

import { useText } from '../catalogue.js';
import type { PageThumbnail } from './thumbnails.js';
import {
  clearPages,
  extendSelection,
  invertPages,
  isPageSelected,
  selectEveryPage,
  togglePage,
  type PageSelection,
} from './selection.js';

export interface PageSelectorProps {
  /**
   * How many pages the document has, or `undefined` before it has been opened.
   *
   * The grid renders nothing at all in the `undefined` case: a placeholder grid of unknown
   * length is a layout shift waiting to happen, and CLS under 0.1 is PR-02.
   */
  readonly pageCount: number | undefined;
  /** What has been drawn so far, keyed by page index. */
  readonly thumbnails: ReadonlyMap<number, PageThumbnail>;
  readonly selection: PageSelection;
  readonly onSelectionChange: (selection: PageSelection) => void;
  /**
   * The heading over the grid, which names the operation — D-16.
   *
   * "Choose pages to remove" and "Choose pages to extract" are different sentences, and a
   * shared component that wrote either of them would be writing the other tool's words.
   */
  readonly headingId: StringId;
  readonly disabled?: boolean;
}

export function PageSelector({
  pageCount,
  thumbnails,
  selection,
  onSelectionChange,
  headingId,
  disabled = false,
}: PageSelectorProps): JSX.Element | null {
  const t = useText();

  if (pageCount === undefined) return null;

  const pages: number[] = [];
  for (let page = 0; page < pageCount; page += 1) pages.push(page);

  const press = (page: number, shiftKey: boolean): void => {
    onSelectionChange(
      shiftKey
        ? extendSelection(selection, page, pageCount)
        : togglePage(selection, page, pageCount),
    );
  };

  const chosen = selection.pages.length;

  return (
    <section class="mp-pages">
      <h2 class="mp-pages__heading">{t(headingId)}</h2>

      <p class="mp-pages__count">
        {/* The plural agrees with the document's length, not with the chosen count. */}
        {t(pageCount === 1 ? 'pages.chosen.one' : 'pages.chosen.other', {
          count: chosen,
          total: pageCount,
        })}
      </p>
      <p class="mp-pages__hint">{t('pages.select-hint')}</p>

      <ol class="mp-pages__grid">
        {pages.map((page) => {
          const thumbnail = thumbnails.get(page);
          const selected = isPageSelected(selection, page);
          return (
            <li class="mp-pages__cell" key={page}>
              <button
                type="button"
                class={selected ? 'mp-page mp-page--selected' : 'mp-page'}
                disabled={disabled}
                aria-pressed={selected}
                // The page's number, which is what the user counts from — one, not zero.
                aria-label={t('pages.page-label', { page: page + 1 })}
                onClick={(event: JSX.TargetedMouseEvent<HTMLButtonElement>) => {
                  press(page, event.shiftKey);
                }}
              >
                {thumbnail === undefined ? (
                  // Drawn but not yet arrived. The box holds the space so that filling it in
                  // does not move the page under the user's finger (PR-02).
                  <span class="mp-page__pending" aria-hidden="true" />
                ) : (
                  <img
                    class="mp-page__image"
                    src={thumbnail.source}
                    width={thumbnail.widthPx}
                    height={thumbnail.heightPx}
                    alt=""
                    aria-hidden="true"
                    decoding="async"
                    // The dimensions are on the element as well as in the style, because the
                    // attribute pair is what reserves the box before the image loads.
                    style={{ aspectRatio: `${thumbnail.widthPx} / ${thumbnail.heightPx}` }}
                  />
                )}
                <span class="mp-page__number" aria-hidden="true">
                  {page + 1}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div class="mp-pages__controls">
        <button
          type="button"
          class="mp-button mp-button--quiet"
          disabled={disabled}
          onClick={() => onSelectionChange(selectEveryPage(pageCount))}
        >
          {t('pages.select-all')}
        </button>
        <button
          type="button"
          class="mp-button mp-button--quiet"
          disabled={disabled}
          onClick={() => onSelectionChange(invertPages(selection, pageCount))}
        >
          {t('pages.invert')}
        </button>
        <button
          type="button"
          class="mp-button mp-button--quiet"
          disabled={disabled || chosen === 0}
          onClick={() => onSelectionChange(clearPages())}
        >
          {t('pages.clear')}
        </button>
      </div>
    </section>
  );
}
