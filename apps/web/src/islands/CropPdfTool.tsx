/**
 * Crop PDF, as the user drives it — FR-107, UI-01, UI-04, UI-10, PR-12, FR-501.
 *
 * The same shape as Batch A's islands — intake, a page grid, an options form, the run
 * lifecycle, result delivery — with the overlay positioner between the grid and the button.
 * Two questions, asked separately, because they are separate: which pages, and which part of
 * them.
 *
 * ## Why this route starts with every page selected
 *
 * FR-107 says "selected or all pages", and the overwhelmingly common use of a crop tool is a
 * whole scanned document with the same wide margins on every page. Making that person press
 * select-all first would be making them do the tool's job. Rotate starts the same way and for
 * the same reason; remove and extract do not, because nobody opens Remove pages wanting to
 * remove all of them.
 *
 * ## Why the crop controls are percentages and the positioner's offsets are points
 *
 * Because they are measuring different things. The box the tool is given is fractions of
 * each page (see `layout/placement.ts`: a document of mixed page sizes is the reason), so the
 * controls that set it are percentages of a page. The positioner is shared with three tools
 * whose offsets are genuinely absolute — a footer margin of half an inch is half an inch
 * whatever the paper — so its own offsets are points.
 *
 * The conversion happens in one direction only, here, against the previewed page's own
 * dimensions, which the thumbnail reports. The alternative was a second offset unit on the
 * shared component, which would be a unit three tools do not use.
 *
 * ## Why `cropBoxFrom` is exported
 *
 * It is this island's one decision, and the component around it cannot be tested — no DOM
 * renderer is installed. Pulling the decision out so it can be is the convention
 * `optionsFrom` in `SplitPdfTool` already follows, and the arithmetic it does is the same
 * `anchoredOrigin` the tool and the preview use, applied to a page one unit square.
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  FractionalBox,
  MaximumDocuments,
  OverlayAnchor,
  OverlayPlacement,
  RegisteredToolId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import { anchoredOrigin } from '@misterpdf/core';
import type { CropPdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  NO_PAGES,
  OverlayPositioner,
  PageSelector,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  selectEveryPage,
  toolActionId,
  toolProgressStrings,
  toolResultStrings,
  toolSelectionHeadingId,
  usePageThumbnails,
  useText,
  useToolRun,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type OverlayControl,
  type PageSelection,
  type Rejection,
} from '@misterpdf/ui';

import { renderPdfThumbnails } from '../thumbnails/render.js';
import { siteAnalytics } from '../analytics/site.js';

export interface CropPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

/**
 * A page one unit square, which is what a fractional box is measured against.
 *
 * The device that keeps the island, the preview and the tool on one geometry function: a
 * fraction of a page is a point on a page whose sides are 1, so `anchoredOrigin` answers the
 * question without a second implementation of it written in fractions.
 */
const UNIT_PAGE = Object.freeze({ x: 0, y: 0, width: 1, height: 1 });

/** Crop asks where, and nothing about how a mark is drawn: a crop box is not drawn. */
const CROP_CONTROLS: readonly OverlayControl[] = Object.freeze<OverlayControl[]>(['anchor']);

const PERCENT = 100; // config-exempt: a percentage is per hundred

/** How much of the page a crop keeps to begin with, and how finely the controls move. */
const DEFAULT_KEPT_PERCENT = 90;
const SIZE_STEP = 1;
const SIZE_MIN = 1;
const SIZE_MAX = 100;

/**
 * The box the tool is given, from what the form holds.
 *
 * Exported for its own test. Everything is a percentage on the way in and a fraction on the
 * way out, because that is the boundary: percentages are what a person reads and fractions
 * are what survives a document of mixed page sizes.
 */
export function cropBoxFrom(
  anchor: OverlayAnchor,
  widthPercent: number,
  heightPercent: number,
  nudgeXPercent: number,
  nudgeYPercent: number,
): FractionalBox {
  const widthFraction = widthPercent / PERCENT;
  const heightFraction = heightPercent / PERCENT;
  const origin = anchoredOrigin(
    {
      anchor,
      offsetXPt: nudgeXPercent / PERCENT,
      offsetYPt: nudgeYPercent / PERCENT,
      // Neutral, and not options anybody sets: a crop box is not drawn onto the page, so it
      // has no opacity, no rotation and no scale of its own. They are here because
      // `anchoredOrigin` is shared with the three tools that do draw something.
      opacity: 1,
      rotationDegrees: 0,
      scale: 1,
    },
    UNIT_PAGE,
    { widthPt: widthFraction, heightPt: heightFraction },
  );

  return {
    leftFraction: origin.x,
    bottomFraction: origin.y,
    widthFraction,
    heightFraction,
  };
}

function createCropWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/crop-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function CropPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: CropPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);
  // Whether the user has narrowed the selection themselves. Until they do, every page is
  // cropped — see the heading for why this route is one of the two that start that way.
  const [narrowed, setNarrowed] = useState(false);

  const [anchor, setAnchor] = useState<OverlayAnchor>('middle-centre');
  const [widthPercent, setWidthPercent] = useState(DEFAULT_KEPT_PERCENT);
  const [heightPercent, setHeightPercent] = useState(DEFAULT_KEPT_PERCENT);
  const [nudgeXPercent, setNudgeXPercent] = useState(0);
  const [nudgeYPercent, setNudgeYPercent] = useState(0);

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<CropPdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createCropWorker,
    deadlines,
  });

  const pageCount = pages.pageCount ?? 0;
  const shown = narrowed ? selection : selectEveryPage(pageCount);
  const cropping = narrowed ? selection.pages.length : pageCount;
  const canStart = run.phase === 'choosing' && cropping > 0;

  // The first page, which is what the positioner previews. The grid has already drawn it, so
  // nothing is rasterised twice.
  const preview = pages.thumbnails.get(0);

  // The nudge is a fraction of the page and the positioner's offsets are points, so the
  // conversion happens here against the previewed page's own dimensions. See the heading.
  const placement: OverlayPlacement = {
    anchor,
    offsetXPt: (nudgeXPercent / PERCENT) * (preview?.widthPt ?? 0),
    offsetYPt: (nudgeYPercent / PERCENT) * (preview?.heightPt ?? 0),
    opacity: 1,
    rotationDegrees: 0,
    scale: 1,
  };

  const onPlacementChange = useCallback((next: OverlayPlacement): void => {
    // Crop drives the anchor and nothing else on the shared control, so that is all that is
    // read back. Taking the whole placement and ignoring most of it would be the alternative,
    // and would silently start honouring a control this route does not render.
    setAnchor(next.anchor);
  }, []);

  const onSelectionChange = useCallback((next: PageSelection): void => {
    setNarrowed(true);
    setSelection(next);
  }, []);

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      setSelection(NO_PAGES);
      setNarrowed(false);
      run.clearOutcome();
    },
    [run],
  );

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setSelection(NO_PAGES);
    setNarrowed(false);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], {
      pages: narrowed ? selection.pages : 'all',
      box: cropBoxFrom(anchor, widthPercent, heightPercent, nudgeXPercent, nudgeYPercent),
    });
  };

  const percentFrom = (event: Event, fallback: number): number => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return fallback;
    return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fallback;
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, cropping)}
        summaryParams={{ count: cropping }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div class="mp-tool">
      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={0}
        selectedCount={0}
        maximumDocuments={maximumDocuments}
        onIntake={onIntake}
        disabled={run.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {pages.failure === undefined ? null : <ErrorNotice error={pages.failure} />}
      {pages.drawing ? <p class="mp-pages__drawing">{t('pages.drawing')}</p> : null}

      <OverlayPositioner
        headingId="tool.crop-pdf.ui.region.heading"
        placement={placement}
        onPlacementChange={onPlacementChange}
        page={preview}
        extent={{
          widthFraction: widthPercent / PERCENT,
          heightFraction: heightPercent / PERCENT,
        }}
        markerShape="window"
        controls={CROP_CONTROLS}
        disabled={run.running}
      >
        <fieldset class="mp-overlay__fields" disabled={run.running}>
          <legend class="mp-overlay__legend">{t('tool.crop-pdf.ui.size.heading')}</legend>
          <label class="mp-overlay__field">
            <span class="mp-overlay__label">{t('tool.crop-pdf.ui.size.width')}</span>
            <input
              type="number"
              min={SIZE_MIN}
              max={SIZE_MAX}
              step={SIZE_STEP}
              value={widthPercent}
              disabled={run.running}
              onInput={(event) => setWidthPercent(percentFrom(event, widthPercent))}
            />
          </label>
          <label class="mp-overlay__field">
            <span class="mp-overlay__label">{t('tool.crop-pdf.ui.size.height')}</span>
            <input
              type="number"
              min={SIZE_MIN}
              max={SIZE_MAX}
              step={SIZE_STEP}
              value={heightPercent}
              disabled={run.running}
              onInput={(event) => setHeightPercent(percentFrom(event, heightPercent))}
            />
          </label>
          <label class="mp-overlay__field">
            <span class="mp-overlay__label">{t('tool.crop-pdf.ui.nudge.x')}</span>
            <input
              type="number"
              step={SIZE_STEP}
              value={nudgeXPercent}
              disabled={run.running}
              onInput={(event) => setNudgeXPercent(percentFrom(event, nudgeXPercent))}
            />
          </label>
          <label class="mp-overlay__field">
            <span class="mp-overlay__label">{t('tool.crop-pdf.ui.nudge.y')}</span>
            <input
              type="number"
              step={SIZE_STEP}
              value={nudgeYPercent}
              disabled={run.running}
              onInput={(event) => setNudgeYPercent(percentFrom(event, nudgeYPercent))}
            />
          </label>
        </fieldset>
      </OverlayPositioner>

      {/* The sentence that keeps this tool honest, next to the control rather than only in
          the page copy below it: somebody cropping an address off a document is about to send
          it on, and a crop hides rather than removes (FR-122). */}
      <p class="mp-overlay__warning">{t('tool.crop-pdf.ui.not-redaction')}</p>

      <PageSelector
        pageCount={pages.pageCount}
        thumbnails={pages.thumbnails}
        selection={shown}
        onSelectionChange={onSelectionChange}
        headingId={toolSelectionHeadingId(toolId)}
        disabled={run.running}
      />

      {run.error === undefined ? null : <ErrorNotice error={run.error} />}
      {run.cancelled ? <p class="mp-cancelled">{t('progress.cancelled')}</p> : null}

      {run.running && run.progress !== undefined ? (
        <ProgressReport
          progress={run.progress}
          strings={toolProgressStrings(toolId)}
          onCancel={run.cancel}
        />
      ) : (
        <button
          type="button"
          class="mp-button mp-button--primary mp-button--action"
          disabled={!canStart}
          onClick={start}
        >
          {t(toolActionId(toolId))}
        </button>
      )}
    </div>
  );
}
