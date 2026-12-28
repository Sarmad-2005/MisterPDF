/**
 * The page grid, for arranging rather than choosing — FR-105, UI-07.
 *
 * `PageSelector`'s sibling. It draws the same thumbnails through the same `PageThumb` and asks
 * the other question: not which pages do you mean, but in what order do you want them.
 *
 * ## Why this is a second component and not a mode on the first
 *
 * Because the two interactions have nothing in common below the picture. A selector holds a
 * set and a press toggles membership; an arranger holds a sequence and a press moves a page
 * past its neighbour. Their state is different, their keyboard affordances are different, and
 * their accessible names are different — one announces whether a page is chosen, the other
 * where it sits. A `mode` prop would make one component the union of both, which is the shape
 * this codebase's own duplication report warns against, and the shared part is the part that
 * has actually been shared: the cell.
 *
 * ## Drag, and the keyboard equivalent that has to exist beside it
 *
 * FR-105 asks for ordering by drag. WCAG 2.1 AA asks for everything to be reachable from a
 * keyboard, and a drag handle is not — so every cell also carries move-back and move-forward
 * buttons, and both paths call the same `moveItem`. This is the arrangement `SelectionList`
 * already uses for merge's file ordering, down to the reason: a grid where dragging and the
 * buttons disagree about what "move forward" means is a bug nobody finds until somebody uses
 * both.
 *
 * `moveItem` is `packages/ui`'s own, already tested, and it is reused rather than reimplemented
 * over indices here. Reordering a list is reordering a list whether its entries are files or
 * page numbers.
 */

import { useState } from 'preact/hooks';
import type { JSX, TargetedDragEvent } from 'preact';
import type { StringId } from '@misterpdf/core';

import { useText } from '../catalogue.js';
import { moveItem } from '../selection/reorder.js';
import { PageThumb } from './PageThumb.js';
import type { PageThumbnail } from './thumbnails.js';

export interface PageArrangerProps {
  /**
   * The arrangement: the document's page indices, in the order they will come out.
   *
   * The whole state of this component, held by the caller. `undefined` before the document has
   * been opened, in which case nothing is drawn — a grid of unknown length is a layout shift
   * waiting to happen (PR-02).
   */
  readonly order: readonly number[] | undefined;
  readonly thumbnails: ReadonlyMap<number, PageThumbnail>;
  readonly onOrderChange: (order: readonly number[]) => void;
  /** The heading over the grid, which names the operation (D-16). */
  readonly headingId: StringId;
  readonly disabled?: boolean;
}

export function PageArranger({
  order,
  thumbnails,
  onOrderChange,
  headingId,
  disabled = false,
}: PageArrangerProps): JSX.Element | null {
  const t = useText();
  const [draggingFrom, setDraggingFrom] = useState<number | undefined>(undefined);

  if (order === undefined || order.length === 0) return null;

  const move = (from: number, to: number): void => {
    if (to < 0 || to >= order.length) return;
    onOrderChange(moveItem(order, from, to));
  };

  return (
    <section class="mp-pages">
      <h2 class="mp-pages__heading">{t(headingId)}</h2>
      <p class="mp-pages__hint">{t('pages.arrange-hint')}</p>

      <ol class="mp-pages__grid">
        {order.map((page, position) => (
          <li
            // Keyed by the page rather than by the position, so that moving a page moves its
            // drawn thumbnail with it instead of making every cell after it redraw.
            key={page}
            class={
              draggingFrom === position
                ? 'mp-pages__cell mp-pages__cell--dragging'
                : 'mp-pages__cell'
            }
            draggable={!disabled}
            onDragStart={() => setDraggingFrom(position)}
            onDragEnd={() => setDraggingFrom(undefined)}
            onDragOver={(event: TargetedDragEvent<HTMLLIElement>) => {
              // Required, or the drop never fires and the cell cannot be a target.
              event.preventDefault();
            }}
            onDrop={(event: TargetedDragEvent<HTMLLIElement>) => {
              event.preventDefault();
              if (draggingFrom !== undefined) move(draggingFrom, position);
              setDraggingFrom(undefined);
            }}
          >
            <span
              class="mp-sheet mp-sheet--static"
              // Both numbers, because either alone is ambiguous in a grid that is being
              // rearranged: which page this is, and where it now sits.
              aria-label={t('pages.at-position', {
                page: page + 1,
                position: position + 1,
                total: order.length,
              })}
            >
              <PageThumb page={page} thumbnail={thumbnails.get(page)} />
            </span>

            <span class="mp-pages__controls">
              <button
                type="button"
                class="mp-button mp-button--icon"
                disabled={disabled || position === 0}
                aria-label={t('pages.move-back')}
                onClick={() => move(position, position - 1)}
              >
                {t('pages.move-back')}
              </button>
              <button
                type="button"
                class="mp-button mp-button--icon"
                disabled={disabled || position === order.length - 1}
                aria-label={t('pages.move-forward')}
                onClick={() => move(position, position + 1)}
              >
                {t('pages.move-forward')}
              </button>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
