/**
 * Marking areas on a page — FR-122, UI-04, UI-07.
 *
 * A page preview to drag boxes across, the boxes already marked on that page, and a button that
 * marks the whole page. It reports each finished box to its owner and knows nothing about what
 * the boxes are for: Redact turns them into removals, and the component would serve any tool
 * that needs a region drawn on a page.
 *
 * ## Why shared rather than Redact's
 *
 * The signature pad's reason: none of it names the operation (D-16), and a pointer component
 * written inside an island is one nothing tests and the next tool copies.
 *
 * ## Pointer events, captured
 *
 * As the signature pad does it: one event model for mouse, pen and finger, the pointer captured
 * on the way down so a drag that leaves the preview still finishes, and `touch-action: none` so
 * a finger's drag is not read as a scroll. A drag too small to be deliberate is dropped
 * (`isDrawnBox`), so a tap on a phone does not mark a speck.
 *
 * ## UI-07
 *
 * Dragging out a rectangle cannot be done from a keyboard. The alternative the component offers
 * is the whole page, which can — a real button — and which is also the right answer more often
 * than it sounds: a page of a statement that is nothing but transactions. The marked boxes are
 * listed, with real buttons to remove them, by the owner, which knows how to name them.
 *
 * > FR-122, UI-04, UI-07
 */

import { useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { WHOLE_PAGE, type FractionalBox } from '@misterpdf/core';

import { useText } from '../catalogue.js';
import { boxBetween, cssBoxOf, isDrawnBox, previewPointOf, type PreviewPoint } from './geometry.js';

/** The picture of the page being marked. */
export interface RegionDrawerPage {
  readonly source: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface RegionDrawerProps {
  /** `undefined` while the page is being drawn. */
  readonly page: RegionDrawerPage | undefined;
  /** The boxes already marked on this page, numbered from 1 in this order. */
  readonly regions: readonly FractionalBox[];
  /** A box finished being drawn, or the whole page. */
  readonly onAdd: (box: FractionalBox) => void;
  readonly disabled?: boolean;
}

export function RegionDrawer({ page, regions, onAdd, disabled = false }: RegionDrawerProps): JSX.Element {
  const t = useText();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const start = useRef<PreviewPoint | undefined>(undefined);
  const [drawing, setDrawing] = useState<FractionalBox | undefined>(undefined);

  const pointOf = (event: PointerEvent): PreviewPoint | undefined => {
    const surface = surfaceRef.current;
    if (surface === null) return undefined;
    return previewPointOf({ x: event.clientX, y: event.clientY }, surface.getBoundingClientRect());
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (disabled || page === undefined) return;
    const point = pointOf(event);
    if (point === undefined) return;
    surfaceRef.current?.setPointerCapture(event.pointerId);
    start.current = point;
    setDrawing(boxBetween(point, point));
  };

  const onPointerMove = (event: PointerEvent): void => {
    const from = start.current;
    if (from === undefined) return;
    const point = pointOf(event);
    if (point !== undefined) setDrawing(boxBetween(from, point));
  };

  const onPointerUp = (event: PointerEvent): void => {
    const from = start.current;
    if (from === undefined) return;
    start.current = undefined;
    setDrawing(undefined);
    const point = pointOf(event);
    if (point === undefined) return;
    const box = boxBetween(from, point);
    if (isDrawnBox(box)) onAdd(box);
  };

  const onPointerCancel = (): void => {
    start.current = undefined;
    setDrawing(undefined);
  };

  return (
    <div class="mp-regions">
      <div
        ref={surfaceRef}
        class="mp-regions__surface"
        role="img"
        aria-label={t('region-drawer.label')}
        style={
          page === undefined
            ? undefined
            : { aspectRatio: `${String(page.widthPx)} / ${String(page.heightPx)}` }
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {page === undefined ? null : (
          <img class="mp-regions__page" src={page.source} alt="" draggable={false} />
        )}
        {regions.map((box, index) => (
          <span key={index} class="mp-regions__box" style={cssBoxOf(box)}>
            <span class="mp-regions__number">{index + 1}</span>
          </span>
        ))}
        {drawing === undefined ? null : (
          <span class="mp-regions__box mp-regions__box--drawing" style={cssBoxOf(drawing)} />
        )}
      </div>
      <button
        type="button"
        class="mp-button"
        disabled={disabled || page === undefined}
        onClick={() => onAdd(WHOLE_PAGE)}
      >
        {t('region-drawer.whole-page')}
      </button>
    </div>
  );
}
