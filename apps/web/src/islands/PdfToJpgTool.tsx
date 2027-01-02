/**
 * PDF to JPG, as the user drives it — FR-112, UI-01, UI-04, UI-05, PR-12, HW-02, FR-501.
 *
 * The page-grid shape of `ExtractPagesTool`, with the one thing no other island in the product
 * has: a choice the user can make that stops the run from being possible at all.
 *
 * ## Why the estimate is shown before the button rather than after the failure
 *
 * HW-02 gives the device 512MB, and 200 pages at 300 dpi is more encoded JPEG than that. The
 * tool refuses such a run rather than exhausting the heap, which is the safety net — but a
 * refusal arriving after the user has chosen pages, chosen a resolution and pressed convert is
 * a refusal they have already spent attention on. So the same projection the tool uses to
 * refuse is run here, against the same ceiling, as the pages and the resolution change: the
 * estimate says what the job will weigh, and the warning appears while both inputs are still
 * one click from being different.
 *
 * It is a projection and it is honest about being one — "about", and a median bytes-per-
 * megapixel figure that a document of photographs beats. The tool measures the real total as
 * pages arrive and refuses there too, which is the case this screen cannot predict.
 *
 * ## Why the resolution is a radio group and not a number
 *
 * Three named choices, each with what it is for. Dots per inch is a unit most people have
 * never had to think about, and a text field invites 1200 — which is sixteen times the pixels
 * of 300 and fails on every document longer than a page. FR-601's callers get the full range
 * (`DPI_BOUNDS`); the route offers the three that are useful.
 */

import { useCallback, useMemo, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  RegisteredToolId,
  StringId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import type { OfferedDpi, PdfToJpgOptions } from '@misterpdf/tools-client';
import {
  DEFAULT_DPI,
  DPI_CHOICES,
  pixelSizeFor,
  pixelsIn,
  projectedOutputBytes,
} from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  NO_PAGES,
  PageSelector,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  blobOf,
  saveBlob,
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
  type PageSelection,
  type Rejection,
} from '@misterpdf/ui';

import { renderPdfThumbnails } from '../thumbnails/render.js';
import { siteAnalytics } from '../analytics/site.js';

export interface PdfToJpgToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  /** The most images one run may produce (INV-4, HW-02). From the registry's `many-documents`. */
  readonly maxOutputDocuments: number;
  /** The ceiling on the total bytes a run may hand back (INV-4, DC-09, HW-02). */
  readonly maxOutputBytes: number;
  readonly toolId: RegisteredToolId;
}

/**
 * What each resolution is for, written out rather than interpolated.
 *
 * Same reason as `SHAPE_STRINGS` in `ExtractPagesTool`: a key assembled from a value is a key
 * the compiler cannot check, and a renamed one would become an empty radio label at runtime.
 */
const DPI_STRINGS: Readonly<Record<OfferedDpi, StringId>> = Object.freeze({
  72: 'tool.pdf-to-jpg.ui.resolution.screen',
  150: 'tool.pdf-to-jpg.ui.resolution.print',
  300: 'tool.pdf-to-jpg.ui.resolution.high',
});

/** A4 in points — what an unmeasured page is assumed to be while the estimate is drawn. */
const ASSUMED_PAGE = Object.freeze({ widthPt: 595.28, heightPt: 841.89 }); // config-exempt: ISO 216

const BYTES_PER_MB = 1_000_000; // config-exempt: the unit the catalogue's `unit.megabytes` names

function createPdfToJpgWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/pdf-to-jpg.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function PdfToJpgTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  maxOutputDocuments,
  maxOutputBytes,
  toolId,
}: PdfToJpgToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);
  const [dpi, setDpi] = useState<OfferedDpi>(DEFAULT_DPI);

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<PdfToJpgOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createPdfToJpgWorker,
    deadlines,
  });

  const chosen = selection.pages.length;
  const canStart = run.phase === 'choosing' && chosen > 0;

  // The same projection the tool refuses on, against the same ceiling. The page size is
  // assumed rather than measured: the thumbnails know the real sizes, but reading them here
  // would make the estimate change as they arrive, and an estimate that moves while you read
  // it is worse than one that is approximately right from the start.
  const projected = useMemo(
    () => projectedOutputBytes(pixelsIn(pixelSizeFor(ASSUMED_PAGE, dpi)), chosen, 'jpg'),
    [dpi, chosen],
  );
  const overBudget = chosen > 0 && (projected > maxOutputBytes || chosen > maxOutputDocuments);

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      setSelection(NO_PAGES);
      run.clearOutcome();
    },
    [run],
  );

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setSelection(NO_PAGES);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], {
      pages: selection.pages,
      dpi,
      maxOutputBytes,
      maxDocuments: maxOutputDocuments,
    });
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, chosen)}
        summaryParams={{ count: chosen }}
        onStartOver={startOver}
        onDownloadAll={(documents) => {
          for (const document of documents) {
            saveBlob(blobOf(document), document.suggestedName);
          }
        }}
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

      <PageSelector
        pageCount={pages.pageCount}
        thumbnails={pages.thumbnails}
        selection={selection}
        onSelectionChange={setSelection}
        headingId={toolSelectionHeadingId(toolId)}
        disabled={run.running}
      />

      <fieldset class="mp-resolution" disabled={run.running}>
        <legend class="mp-resolution__legend">{t('tool.pdf-to-jpg.ui.resolution.heading')}</legend>
        <p class="mp-resolution__note">{t('tool.pdf-to-jpg.ui.resolution.note')}</p>
        {DPI_CHOICES.map((candidate) => (
          <label class="mp-resolution__option" key={candidate}>
            <input
              type="radio"
              name="pdf-to-jpg-dpi"
              value={candidate}
              checked={dpi === candidate}
              onChange={() => setDpi(candidate)}
            />
            <span class="mp-resolution__label">{t(DPI_STRINGS[candidate])}</span>
          </label>
        ))}

        {/* Only once there is something to estimate. Nothing chosen, nothing to say. */}
        {chosen === 0 ? null : (
          <p class="mp-resolution__estimate">
            {t('tool.pdf-to-jpg.ui.estimate', {
              size: t('unit.megabytes', { value: Math.max(1, Math.round(projected / BYTES_PER_MB)) }),
            })}
          </p>
        )}
      </fieldset>

      {/* The warning, while both inputs are still one click from being different. */}
      {overBudget ? (
        <p class="mp-resolution__warning" role="status">
          {t('tool.pdf-to-jpg.ui.budget.warning', { count: chosen })}
        </p>
      ) : null}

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
