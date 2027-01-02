/**
 * Add page numbers, as the user drives it — FR-108, UI-01, UI-04, UI-11, PR-12, FR-501.
 *
 * Intake, the overlay positioner, a format choice, a page grid, the run lifecycle, result
 * delivery. The same shape as the other Batch B routes, and the one thing worth reading this
 * file for is where the words on the page come from.
 *
 * ## The format is a template out of the catalogue, not a name the tool understands
 *
 * "Page 3 of 10" has two English words in it and they end up **inside the user's document**.
 * So the radio buttons carry two catalogue keys each — a label somebody reads while choosing,
 * and the template that is drawn — and the tool is handed the template. A translator who
 * changes `format.page-of-total.template` changes what appears on the page, which is what
 * UI-11 asks for and what a `format: 'page-n-of-total'` union could never have delivered.
 *
 * `formatTemplateId` is the derivation, and it is exported with `FORMATS` so the pairing is
 * asserted rather than trusted: a label with no template beside it is a radio button that
 * stamps nothing.
 *
 * ## Why this route starts with every page selected
 *
 * Numbering a whole document is the common case. Rotate and crop start the same way; remove
 * and extract do not, because nobody opens Remove pages wanting to remove all of them.
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  OverlayPlacement,
  RegisteredToolId,
  StringId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import type { AddPageNumbersOptions } from '@misterpdf/tools-client';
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

export interface AddPageNumbersToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

/**
 * The four formats FR-108 asks for, as catalogue keys.
 *
 * Exported with `formatTemplateId` so a test can assert that each one has a template beside
 * it. A label with no template is a radio button that stamps nothing, and nothing else in the
 * system would notice.
 */
export const FORMATS = ['plain', 'of-total', 'page-number', 'page-of-total'] as const;

/** One of the four. */
export type PageNumberFormat = (typeof FORMATS)[number];

/** The label somebody reads while choosing. */
export function formatLabelId(format: PageNumberFormat): StringId {
  return `tool.add-page-numbers.ui.format.${format}`;
}

/** The template that is drawn into the document. */
export function formatTemplateId(format: PageNumberFormat): StringId {
  return `tool.add-page-numbers.ui.format.${format}.template`;
}

/** Position and nothing else: a page number is not rotated, faded or resized by placement. */
const NUMBER_CONTROLS: readonly OverlayControl[] = Object.freeze<OverlayControl[]>([
  'anchor',
  'offset',
]);

/** Half an inch, which is where a page number sits on almost every printed document. */
const DEFAULT_MARGIN_PT = 36;
const DEFAULT_FONT_SIZE_PT = 10;
const FONT_SIZE_MIN = 4;
const FONT_SIZE_MAX = 72;

const DEFAULT_PLACEMENT: OverlayPlacement = Object.freeze({
  anchor: 'bottom-centre',
  offsetXPt: 0,
  offsetYPt: DEFAULT_MARGIN_PT,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

function createNumbersWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/add-page-numbers.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function AddPageNumbersTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: AddPageNumbersToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);
  const [narrowed, setNarrowed] = useState(false);

  const [placement, setPlacement] = useState<OverlayPlacement>(DEFAULT_PLACEMENT);
  const [format, setFormat] = useState<PageNumberFormat>('plain');
  const [startAt, setStartAt] = useState(1);
  const [fontSizePt, setFontSizePt] = useState(DEFAULT_FONT_SIZE_PT);

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<AddPageNumbersOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createNumbersWorker,
    deadlines,
  });

  const pageCount = pages.pageCount ?? 0;
  const shown = narrowed ? selection : selectEveryPage(pageCount);
  const numbering = narrowed ? selection.pages.length : pageCount;
  const canStart = run.phase === 'choosing' && numbering > 0;

  const preview = pages.thumbnails.get(0);
  const template = t(formatTemplateId(format));

  // What the first stamped page will actually say, shown inside the preview marker. The same
  // template the tool is given, so the sample cannot drift from the output.
  const sample = template
    .replace('{n}', String(startAt))
    .replace('{total}', String(startAt + Math.max(numbering, 1) - 1));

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
      placement,
      startAt,
      template,
      fontSizePt,
    });
  };

  const numberFrom = (event: Event, fallback: number): number => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return fallback;
    return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fallback;
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, numbering)}
        summaryParams={{ count: numbering }}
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
        headingId="tool.add-page-numbers.ui.position.heading"
        placement={placement}
        onPlacementChange={setPlacement}
        page={preview}
        // A sensible share of the page for a short line of text, so the marker is something a
        // finger can see rather than a hairline. The tool measures the real text; this is the
        // preview's stand-in for it.
        extent={{ widthFraction: 0.2, heightFraction: 0.035 }}
        markerShape="content"
        sampleText={sample}
        controls={NUMBER_CONTROLS}
        disabled={run.running}
      >
        <fieldset class="mp-overlay__fields" disabled={run.running}>
          <legend class="mp-overlay__legend">
            {t('tool.add-page-numbers.ui.format.heading')}
          </legend>
          {FORMATS.map((candidate) => (
            <label class="mp-overlay__option" key={candidate}>
              <input
                type="radio"
                name="page-number-format"
                value={candidate}
                checked={format === candidate}
                onChange={() => setFormat(candidate)}
              />
              <span class="mp-overlay__label">{t(formatLabelId(candidate))}</span>
            </label>
          ))}
        </fieldset>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.add-page-numbers.ui.start-at')}</span>
          <input
            type="number"
            step={1}
            value={startAt}
            disabled={run.running}
            onInput={(event) => setStartAt(numberFrom(event, startAt))}
          />
        </label>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.add-page-numbers.ui.font-size')}</span>
          <input
            type="number"
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            step={1}
            value={fontSizePt}
            disabled={run.running}
            onInput={(event) => setFontSizePt(numberFrom(event, fontSizePt))}
          />
        </label>
      </OverlayPositioner>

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
