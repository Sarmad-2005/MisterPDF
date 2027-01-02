/**
 * Compare PDF, as the user drives it — FR-125, UI-01, UI-04, UI-10, UI-11, FR-501.
 *
 * Two slots rather than a list, because the order is the meaning: the first is the earlier
 * version, and the tool reports what the second removed and added relative to it. Each slot is
 * labelled with which version it is, and one button swaps them — the mistake people make is
 * adding them the wrong way round, and a swap is the whole correction.
 *
 * ## The result is shown, not only offered
 *
 * FR-125 asks for the documents side by side with the differences highlighted, so the result
 * screen shows the comparison above the download rather than only offering a file. It is the
 * tool's own output — an HTML page — in a frame with an empty `sandbox`: no script, no form, no
 * navigation, no same-origin access, whatever the page contained. The page also carries its own
 * policy forbidding anything but its inline style (`report.ts`). What is on screen and what is
 * downloaded are one file.
 *
 * The report's words — its title, the summary sentence, the page label — come from the catalogue
 * here and travel to the tool as options, because a tool holds no sentences (UI-11).
 */

import { useCallback, useMemo, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  RegisteredToolId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import type { ComparePdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  RejectionList,
  ResultDelivery,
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

export interface ComparePdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly minimumDocuments: number;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

function createComparePdfWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/compare-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

/** The slots, in order: the earlier version first. */
const SLOT_LABELS = Object.freeze(['tool.compare-pdf.ui.before', 'tool.compare-pdf.ui.after'] as const);

export function ComparePdfTool({
  acceptedFormats,
  maximumDocuments,
  minimumDocuments,
  limits,
  deadlines,
  toolId,
}: ComparePdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<readonly AcceptedFile[]>([]);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);

  const run = useToolRun<ComparePdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createComparePdfWorker,
    deadlines,
  });

  const selectedBytes = selected.reduce((sum, file) => sum + file.sizeBytes, 0);
  const canStart = run.phase === 'choosing' && selected.length >= minimumDocuments;

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      // Fills the empty slots in order. Intake already refuses a third file (D-6), counting the
      // ones held, so `accepted` never overflows the two slots.
      setSelected((current) => [...current, ...outcome.accepted]);
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  const remove = (index: number): void => {
    setSelected((current) => current.filter((_file, at) => at !== index));
    run.clearOutcome();
  };

  const swap = (): void => {
    setSelected((current) => [...current].reverse());
    run.clearOutcome();
  };

  const startOver = (): void => {
    setSelected([]);
    setRejections([]);
    run.reset();
  };

  const start = (): void => {
    if (!canStart) return;
    setRejections([]);
    run.start(selected, {
      labels: {
        title: t('tool.compare-pdf.ui.report.title'),
        identical: t('tool.compare-pdf.ui.report.identical'),
        summary: t('tool.compare-pdf.ui.report.summary'),
        page: t('tool.compare-pdf.ui.report.page'),
      },
    });
  };

  const report = run.phase === 'done' ? run.output?.[0] : undefined;
  const reportHtml = useMemo(
    () => (report === undefined ? undefined : new TextDecoder().decode(report.bytes)),
    [report],
  );

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <div class="mp-tool">
        {reportHtml === undefined ? null : (
          <iframe
            class="mp-compare__report"
            title={t('tool.compare-pdf.ui.report.title')}
            sandbox=""
            srcdoc={reportHtml}
          />
        )}
        {/* Counted in documents compared, not files produced: there is always one report. */}
        <ResultDelivery
          documents={run.output}
          strings={toolResultStrings(toolId, selected.length)}
          summaryParams={{ count: selected.length }}
          onStartOver={startOver}
        />
      </div>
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

      {selected.length === 0 ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <ol class="mp-compare__slots">
            {selected.map((file, index) => (
              <li key={`${index}-${file.name}`} class="mp-compare__slot">
                <span class="mp-compare__role">{t(SLOT_LABELS[index] ?? 'tool.compare-pdf.ui.after')}</span>
                <span class="mp-chosen__name">{file.name}</span>
                <button
                  type="button"
                  class="mp-button mp-button--quiet"
                  disabled={run.running}
                  onClick={() => remove(index)}
                >
                  {t('selection.remove')}
                </button>
              </li>
            ))}
          </ol>
          {selected.length === 2 ? (
            <button type="button" class="mp-button" disabled={run.running} onClick={swap}>
              {t('tool.compare-pdf.ui.swap')}
            </button>
          ) : (
            <p class="mp-overlay__note">{t('tool.compare-pdf.ui.needed')}</p>
          )}
        </section>
      )}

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
