/**
 * The selected files, and their order — FR-101, UI-07.
 *
 * FR-101 asks for ordering by drag. WCAG 2.1 AA asks for everything to be reachable from a
 * keyboard, and a drag handle is not. So both are offered on every row, and both call the
 * same `moveItem`: a list where dragging and the buttons disagree about what "move up"
 * means is a bug nobody finds until someone uses both.
 *
 * An ordered list, because it is one. The position is announced per row rather than left to
 * be inferred from visual order, which a screen reader does not have.
 *
 * ## Why "add one more file" is not an error
 *
 * A selection of one is not a failure and has no kind in the taxonomy. It is a state the
 * interface describes — the action stays unavailable and says what would make it available
 * (UI-10). An error would be the wrong shape: there is nothing to report and nothing went
 * wrong.
 */

import { useState } from 'preact/hooks';
import type { JSX, TargetedDragEvent } from 'preact';
import type { StringId } from '@misterpdf/core';

import { useText } from '../catalogue.js';

/**
 * What the list needs about a file: its name.
 *
 * Not `InputDocument`. The selection holds file handles rather than contents until a run
 * starts (see `intake/accept.ts`), and a list that asked for the bytes in order to print a
 * name would have forced them to be read.
 */
export interface SelectedFile {
  readonly name: string;
}

export interface SelectionListProps {
  readonly documents: readonly SelectedFile[];
  /**
   * The words over the list, which name the operation — D-16.
   *
   * A `StringId` rather than a string, so the catalogue stays the one place text lives
   * (UI-11), and a prop rather than `t('selection.heading')`, because this component
   * rendered "Files to merge" on every route that used it. The caller supplies
   * `toolUiStringId(id, 'selection.heading')` and the type system guarantees the key
   * exists for every tool in the registry.
   */
  readonly headingId: StringId;
  readonly minimumDocuments: number;
  readonly onReorder: (from: number, to: number) => void;
  readonly onRemove: (index: number) => void;
  readonly onClear: () => void;
  readonly disabled?: boolean;
}

export function SelectionList({
  documents,
  headingId,
  minimumDocuments,
  onReorder,
  onRemove,
  onClear,
  disabled = false,
}: SelectionListProps): JSX.Element | null {
  const t = useText();
  const [draggingFrom, setDraggingFrom] = useState<number | undefined>(undefined);

  if (documents.length === 0) return null;

  const count = documents.length;

  return (
    <section class="mp-selection">
      <h2 class="mp-selection__heading">{t(headingId)}</h2>
      <p class="mp-selection__count">
        {t(count === 1 ? 'selection.count.one' : 'selection.count.other', { count })}
      </p>
      <p class="mp-selection__hint">{t('selection.reorder-hint')}</p>

      <ol class="mp-selection__list">
        {documents.map((document, index) => (
          <li
            key={`${document.name}:${index}`}
            class={draggingFrom === index ? 'mp-selection__item mp-selection__item--dragging' : 'mp-selection__item'}
            draggable={!disabled}
            aria-label={t('selection.position', { position: index + 1, total: count })}
            onDragStart={() => setDraggingFrom(index)}
            onDragEnd={() => setDraggingFrom(undefined)}
            onDragOver={(event: TargetedDragEvent<HTMLLIElement>) => {
              // Required, or the drop never fires and the row cannot be a target.
              event.preventDefault();
            }}
            onDrop={(event: TargetedDragEvent<HTMLLIElement>) => {
              event.preventDefault();
              if (draggingFrom !== undefined) onReorder(draggingFrom, index);
              setDraggingFrom(undefined);
            }}
          >
            <span class="mp-selection__position" aria-hidden="true">
              {index + 1}
            </span>
            <span class="mp-selection__name">{document.name}</span>

            <span class="mp-selection__controls">
              <button
                type="button"
                class="mp-button mp-button--icon"
                disabled={disabled || index === 0}
                aria-label={t('selection.move-up')}
                onClick={() => onReorder(index, index - 1)}
              >
                {t('selection.move-up')}
              </button>
              <button
                type="button"
                class="mp-button mp-button--icon"
                disabled={disabled || index === count - 1}
                aria-label={t('selection.move-down')}
                onClick={() => onReorder(index, index + 1)}
              >
                {t('selection.move-down')}
              </button>
              <button
                type="button"
                class="mp-button mp-button--icon"
                disabled={disabled}
                aria-label={t('selection.remove')}
                onClick={() => onRemove(index)}
              >
                {t('selection.remove')}
              </button>
            </span>
          </li>
        ))}
      </ol>

      {count < minimumDocuments ? (
        <p class="mp-selection__needs-more">{t('selection.needs-more')}</p>
      ) : null}

      <button type="button" class="mp-button mp-button--quiet" disabled={disabled} onClick={onClear}>
        {t('selection.clear')}
      </button>
    </section>
  );
}
