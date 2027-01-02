/**
 * JPG to PDF, as the user drives it — FR-111, UI-01, UI-04, UI-11, PR-12, FR-501.
 *
 * Merge's screen with a form on it. The gesture is the same one — an ordered list of files
 * the user arranges by dragging — because the choice is the same choice: what order the pages
 * come out in. `SelectionList` and `moveItem` are reused rather than reimplemented, which is
 * what keeps "drag to reorder" behaving identically on both routes.
 *
 * ## Why the page grid is not here
 *
 * The other three Batch C routes rasterise pages and show a thumbnail grid. This one has no
 * pages to show: the input is images, and the browser already renders those. Pulling pdf.js
 * onto this route to preview pictures the browser can display natively would cost 107KB over
 * the wire for nothing.
 *
 * ## Orientation, when it has nothing to act on
 *
 * Choosing to match each image makes orientation meaningless, because the page takes the
 * picture's shape either way. The control is disabled and a sentence says why. Greying it out
 * silently is the version of this that leaves the user wondering what they did wrong.
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  RegisteredToolId,
  StringId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import {
  ORIENTATIONS,
  PAGE_SIZES,
  type JpgToPdfOptions,
  type Orientation,
  type PageSizeName,
} from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  moveItem,
  ProgressReport,
  RejectionList,
  removeItem,
  ResultDelivery,
  SelectionList,
  toolActionId,
  toolProgressStrings,
  toolResultStrings,
  toolSelectionHeadingId,
  useText,
  useToolRun,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type Rejection,
} from '@misterpdf/ui';
import { siteAnalytics } from '../analytics/site.js';

export interface JpgToPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly minimumDocuments: number;
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

/** The label for one page size. Exported with `PAGE_SIZES` so the pairing can be asserted. */
export function pageSizeLabelId(size: PageSizeName): StringId {
  return `tool.jpg-to-pdf.ui.page-size.${size}`;
}

/** The label for one orientation. */
export function orientationLabelId(orientation: Orientation): StringId {
  return `tool.jpg-to-pdf.ui.orientation.${orientation}`;
}

/** Half an inch, which is a margin that looks deliberate without wasting the sheet. */
const DEFAULT_MARGIN_PT = 36;
const MARGIN_MIN = 0;
const MARGIN_MAX = 280;

function createJpgToPdfWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/jpg-to-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function JpgToPdfTool({
  acceptedFormats,
  minimumDocuments,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: JpgToPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<readonly AcceptedFile[]>([]);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);

  const [pageSize, setPageSize] = useState<PageSizeName>('a4');
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [marginPt, setMarginPt] = useState(DEFAULT_MARGIN_PT);

  const run = useToolRun<JpgToPdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createJpgToPdfWorker,
    deadlines,
  });

  const selectedBytes = selected.reduce((total, entry) => total + entry.sizeBytes, 0);
  const canStart = run.phase === 'choosing' && selected.length >= minimumDocuments;
  const orientationApplies = pageSize !== 'fit';

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      setSelected((current) => [...current, ...outcome.accepted]);
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  const startOver = (): void => {
    setSelected([]);
    setRejections([]);
    run.reset();
  };

  const start = (): void => {
    if (!canStart) return;
    setRejections([]);
    run.start(selected, { pageSize, orientation, marginPt });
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
        // The count is what went in: this always produces one document, and "converted 1
        // image" is not the sentence about twelve photographs.
        strings={toolResultStrings(toolId, run.inputCount)}
        summaryParams={{ count: run.inputCount }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div class="mp-tool">
      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={selectedBytes}
        maximumDocuments={maximumDocuments}
        selectedCount={selected.length}
        onIntake={onIntake}
        disabled={run.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      <SelectionList
        documents={selected}
        headingId={toolSelectionHeadingId(toolId)}
        minimumDocuments={minimumDocuments}
        disabled={run.running}
        onReorder={(from, to) => setSelected((current) => moveItem(current, from, to))}
        onRemove={(index) => setSelected((current) => removeItem(current, index))}
        onClear={() => setSelected([])}
      />

      <section class="mp-overlay__fields">
        <h3 class="mp-overlay__legend">{t('tool.jpg-to-pdf.ui.page-size.heading')}</h3>
        {PAGE_SIZES.map((candidate) => (
          <label class="mp-overlay__option" key={candidate}>
            <input
              type="radio"
              name="jpg-to-pdf-page-size"
              value={candidate}
              checked={pageSize === candidate}
              disabled={run.running}
              onChange={() => setPageSize(candidate)}
            />
            <span class="mp-overlay__label">{t(pageSizeLabelId(candidate))}</span>
          </label>
        ))}

        <h3 class="mp-overlay__legend">{t('tool.jpg-to-pdf.ui.orientation.heading')}</h3>
        {ORIENTATIONS.map((candidate) => (
          <label class="mp-overlay__option" key={candidate}>
            <input
              type="radio"
              name="jpg-to-pdf-orientation"
              value={candidate}
              checked={orientation === candidate}
              disabled={run.running || !orientationApplies}
              onChange={() => setOrientation(candidate)}
            />
            <span class="mp-overlay__label">{t(orientationLabelId(candidate))}</span>
          </label>
        ))}
        {orientationApplies ? null : (
          <p class="mp-overlay__note">{t('tool.jpg-to-pdf.ui.orientation.ignored')}</p>
        )}

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.jpg-to-pdf.ui.margin')}</span>
          <input
            type="number"
            min={MARGIN_MIN}
            max={MARGIN_MAX}
            step={1}
            value={marginPt}
            disabled={run.running}
            onInput={(event) => setMarginPt(numberFrom(event, marginPt))}
          />
        </label>
      </section>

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
