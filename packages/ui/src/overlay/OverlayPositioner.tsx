/**
 * Where something goes on a page, chosen by looking at it — FR-107, FR-108, FR-109, FR-110,
 * UI-02, UI-07.
 *
 * A picture of the first page, a nine-point grid, two offsets, and the three ways a mark is
 * drawn. Four tools in Batch B place something onto a page and none of the choosing is
 * specific to any of them: crop asks which part of the page to keep, page numbers and header
 * and footer ask where the text sits, a watermark asks all of it at once.
 *
 * ## What is here, and what deliberately is not
 *
 * The same division `PageSelector` makes, for the same reason. The geometry is
 * `anchoredOrigin` in `packages/core` — shared with the tools, so the preview and the output
 * cannot disagree — and the unit conversion is `preview.ts`, which is tested. What is left
 * here is markup, handlers that each forward to one of those, and no arithmetic worth
 * getting wrong.
 *
 * The page picture arrives as a `PageThumbnail`, which means this component renders no
 * engine and starts no render of its own: the grid these tools already show has drawn every
 * page, and the preview is the first of them. One rasterisation serves both, which on a
 * 500-page document is the difference between one engine run and two (HW-02, PR-12).
 *
 * ## Why the controls are a list rather than all of them
 *
 * Because not every tool has every question. Crop has no opacity — a crop box is not drawn
 * onto the page, it is the page's new edge — and a page number has no business being
 * rotated 45 degrees. Rendering a control a tool does not use would be offering a choice
 * that changes nothing, which is worse than offering none: the person sets it, nothing
 * happens, and they conclude the tool is broken.
 *
 * So each tool names the controls it drives. The alternative was five booleans, which is the
 * same thing with more ways to spell it, or one component per tool, which is the duplication
 * this exists to prevent.
 *
 * ## Keyboard and screen readers
 *
 * UI-07 is WCAG 2.1 AA. The nine anchors are real `<button>`s with `aria-pressed`, inside a
 * group with a name, so the grid is reachable by Tab and each point announces whether it is
 * chosen — a grid of nine unlabelled squares being the classic way to fail this. The
 * offsets, opacity, rotation and size are native range and number inputs with labels, which
 * are operable by keyboard without anything being written here.
 *
 * The preview is `aria-hidden`: it is a picture of a choice the controls already state, and
 * a screen reader announcing a marker's position in percentages is noise rather than
 * information.
 */

import type { OverlayAnchor, OverlayPlacement, StringId } from '@misterpdf/core';
import { OVERLAY_ANCHORS } from '@misterpdf/core';
import type { ComponentChildren, JSX } from 'preact';

import { useText } from '../catalogue.js';
import type { PageThumbnail } from '../pages/thumbnails.js';
import { previewBoxOf, type OverlayExtent } from './preview.js';

/**
 * One of the five groups of control.
 *
 * Named rather than numbered so that a tool's declaration reads as what it offers:
 * `['anchor', 'offset', 'opacity', 'rotation', 'scale']` is a watermark and
 * `['anchor', 'offset']` is a page number.
 */
export type OverlayControl = 'anchor' | 'offset' | 'opacity' | 'rotation' | 'scale';

/**
 * What the marker in the preview represents.
 *
 * `content` is a thing drawn onto the page — a watermark, a page number — and is shown as
 * what it is. `window` is the part of the page that survives, which is crop: everything
 * outside it is shaded, because what the person is choosing is what they are throwing away.
 */
export type OverlayMarkerShape = 'content' | 'window';

export interface OverlayPositionerProps {
  /**
   * The heading over the whole control, which names the operation — D-16.
   *
   * "Where to put the watermark" and "Which part of the page to keep" are different
   * sentences, and a shared component that wrote either would be writing the other tool's
   * words.
   */
  readonly headingId: StringId;
  readonly placement: OverlayPlacement;
  readonly onPlacementChange: (placement: OverlayPlacement) => void;
  /**
   * The page to preview, or `undefined` before one has been drawn.
   *
   * The first page of the document, supplied by the caller from the same thumbnails the page
   * grid is showing. Which page is the caller's choice and not this component's: a tool that
   * previews the selected page rather than the first one would be right to.
   */
  readonly page: PageThumbnail | undefined;
  /** How large the placed thing is, as a fraction of the page. */
  readonly extent: OverlayExtent;
  readonly markerShape: OverlayMarkerShape;
  /**
   * What to show inside the marker, where there is something to show.
   *
   * The user's own typing — a watermark's text, a sample page number — so a `string` rather
   * than a `StringId`, exactly as `SelectionList` takes a file name. It is rendered inside
   * the preview and nowhere else, never logged, and never put into an error (INV-6).
   *
   * `| undefined` is written out because `exactOptionalPropertyTypes` is on: a caller that
   * computes the value and may legitimately have none — the watermark island, where an image
   * watermark has no sample text — cannot pass `undefined` to a bare optional property.
   */
  readonly sampleText?: string | undefined;
  readonly controls: readonly OverlayControl[];
  /** Extra controls the tool contributes, rendered under the shared ones. */
  readonly children?: ComponentChildren;
  readonly disabled?: boolean;
}

/** The step and range of each slider. Interface granularity, not a limit on the format. */
const OPACITY_STEP = 0.05;
const ROTATION_STEP = 15;
const ROTATION_LIMIT = 180;
const SCALE_STEP = 0.1;
const SCALE_MIN = 0.1;
const SCALE_MAX = 4;
const OFFSET_STEP = 1;

const PERCENT = 100; // config-exempt: a percentage is per hundred

export function OverlayPositioner({
  headingId,
  placement,
  onPlacementChange,
  page,
  extent,
  markerShape,
  sampleText,
  controls,
  children,
  disabled = false,
}: OverlayPositionerProps): JSX.Element {
  const t = useText();

  const shows = (control: OverlayControl): boolean => controls.includes(control);
  const change = (patch: Partial<OverlayPlacement>): void => {
    onPlacementChange({ ...placement, ...patch });
  };

  // `valueAsNumber` rather than parsing `value`: an empty number input reports `''`, which
  // parses to `NaN` and would be handed to the tool as an offset. `NaN` fails the type check
  // here and is coerced to the value already in force, so clearing the field leaves the
  // placement alone rather than invalidating it mid-edit.
  const numberFrom = (event: Event, fallback: number): number => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return fallback;
    return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fallback;
  };

  const marker = page === undefined ? undefined : previewBoxOf(placement, extent, page);

  return (
    <section class="mp-overlay">
      <h2 class="mp-overlay__heading">{t(headingId)}</h2>

      <div class="mp-overlay__layout">
        <figure class="mp-overlay__preview" aria-hidden="true">
          {page === undefined || marker === undefined ? (
            <p class="mp-overlay__pending">{t('overlay.preview.pending')}</p>
          ) : (
            <div
              class="mp-overlay__sheet"
              style={{ aspectRatio: `${page.widthPt} / ${page.heightPt}` }}
            >
              <img class="mp-overlay__page" src={page.source} alt="" decoding="async" />
              {markerShape === 'window' ? (
                // Crop. The shading is outside the window rather than inside it, because what
                // is being chosen is what survives and the part that goes is the part worth
                // showing as going.
                <div
                  class="mp-overlay__window"
                  style={{
                    left: `${marker.leftPercent}%`,
                    top: `${marker.topPercent}%`,
                    width: `${marker.widthPercent}%`,
                    height: `${marker.heightPercent}%`,
                  }}
                />
              ) : (
                <div
                  class="mp-overlay__mark"
                  style={{
                    left: `${marker.leftPercent}%`,
                    top: `${marker.topPercent}%`,
                    width: `${marker.widthPercent}%`,
                    height: `${marker.heightPercent}%`,
                    opacity: placement.opacity,
                    // Negated: PDF measures rotation anticlockwise and CSS clockwise, so the
                    // preview would turn the other way from the output without this.
                    transform: `rotate(${-placement.rotationDegrees}deg)`,
                  }}
                >
                  {sampleText === undefined ? null : (
                    <span class="mp-overlay__sample">{sampleText}</span>
                  )}
                </div>
              )}
            </div>
          )}
        </figure>

        <div class="mp-overlay__controls">
          {shows('anchor') ? (
            <fieldset class="mp-overlay__anchors" disabled={disabled}>
              <legend class="mp-overlay__legend">{t('overlay.anchor.heading')}</legend>
              <div class="mp-overlay__grid">
                {OVERLAY_ANCHORS.map((anchor: OverlayAnchor) => (
                  <button
                    key={anchor}
                    type="button"
                    class="mp-overlay__anchor"
                    aria-pressed={placement.anchor === anchor}
                    aria-label={t(`overlay.anchor.${anchor}`)}
                    disabled={disabled}
                    onClick={() => change({ anchor })}
                  >
                    <span class="mp-overlay__dot" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}

          {shows('offset') ? (
            <fieldset class="mp-overlay__fields" disabled={disabled}>
              <legend class="mp-overlay__legend">{t('overlay.offset.heading')}</legend>
              <label class="mp-overlay__field">
                <span class="mp-overlay__label">{t('overlay.offset.x')}</span>
                <input
                  type="number"
                  step={OFFSET_STEP}
                  value={placement.offsetXPt}
                  disabled={disabled}
                  onInput={(event) =>
                    change({ offsetXPt: numberFrom(event, placement.offsetXPt) })
                  }
                />
              </label>
              <label class="mp-overlay__field">
                <span class="mp-overlay__label">{t('overlay.offset.y')}</span>
                <input
                  type="number"
                  step={OFFSET_STEP}
                  value={placement.offsetYPt}
                  disabled={disabled}
                  onInput={(event) =>
                    change({ offsetYPt: numberFrom(event, placement.offsetYPt) })
                  }
                />
              </label>
            </fieldset>
          ) : null}

          {shows('opacity') ? (
            <label class="mp-overlay__field">
              <span class="mp-overlay__label">
                {t('overlay.opacity', { percent: Math.round(placement.opacity * PERCENT) })}
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={OPACITY_STEP}
                value={placement.opacity}
                disabled={disabled}
                onInput={(event) => change({ opacity: numberFrom(event, placement.opacity) })}
              />
            </label>
          ) : null}

          {shows('rotation') ? (
            <label class="mp-overlay__field">
              <span class="mp-overlay__label">
                {t('overlay.rotation', { degrees: Math.round(placement.rotationDegrees) })}
              </span>
              <input
                type="range"
                min={-ROTATION_LIMIT}
                max={ROTATION_LIMIT}
                step={ROTATION_STEP}
                value={placement.rotationDegrees}
                disabled={disabled}
                onInput={(event) =>
                  change({ rotationDegrees: numberFrom(event, placement.rotationDegrees) })
                }
              />
            </label>
          ) : null}

          {shows('scale') ? (
            <label class="mp-overlay__field">
              <span class="mp-overlay__label">
                {t('overlay.scale', { percent: Math.round(placement.scale * PERCENT) })}
              </span>
              <input
                type="range"
                min={SCALE_MIN}
                max={SCALE_MAX}
                step={SCALE_STEP}
                value={placement.scale}
                disabled={disabled}
                onInput={(event) => change({ scale: numberFrom(event, placement.scale) })}
              />
            </label>
          ) : null}

          {children}
        </div>
      </div>
    </section>
  );
}
