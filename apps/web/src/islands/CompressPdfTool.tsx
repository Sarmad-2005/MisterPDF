/**
 * Compress PDF, as the user drives it — FR-115, UI-01, UI-04, UI-05, UI-10, PR-12, FR-501.
 *
 * Intake, three levels, a sentence saying where the saving comes from, the run lifecycle, and a
 * result screen that says how large the file was and how large it is now.
 *
 * ## The size report
 *
 * Computed here, from the file the user chose and the document that came back
 * (`compress/report.ts`), so the figures are the download's own. When nothing could be saved
 * the tool hands back the original and the report says so in a sentence, rather than showing
 * "0% smaller" beside two identical numbers and leaving the user to work out why.
 *
 * ## Why the levels are listed here as well as in the tool
 *
 * A value import from `@misterpdf/tools-client` would put pdf-lib in this page's bundle, which
 * is what every island avoids. So the list is restated, typed against the tool's own union, and
 * `compress/report.test.ts` asserts the two are the same.
 *
 * > FR-115, UI-01, UI-05, UI-10, PR-12, FR-501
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
import type { CompressionLevel, CompressPdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  toolActionId,
  toolProgressStrings,
  toolResultStrings,
  useText,
  useToolRun,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type Rejection,
} from '@misterpdf/ui';

import { compressionReport, sizeOf } from './compress/report.js';
import { siteAnalytics } from '../analytics/site.js';

export interface CompressPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

/** The three levels, gentlest first. See the heading for why they are restated. */
export const LEVELS: readonly CompressionLevel[] = Object.freeze<CompressionLevel[]>([
  'light',
  'balanced',
  'strong',
]);

const DEFAULT: CompressionLevel = 'balanced';

const LEVEL_LABEL: Readonly<Record<CompressionLevel, { label: StringId; hint: StringId }>> = Object.freeze({
  light: { label: 'tool.compress-pdf.ui.level.light', hint: 'tool.compress-pdf.ui.level.light.hint' },
  balanced: { label: 'tool.compress-pdf.ui.level.balanced', hint: 'tool.compress-pdf.ui.level.balanced.hint' },
  strong: { label: 'tool.compress-pdf.ui.level.strong', hint: 'tool.compress-pdf.ui.level.strong.hint' },
});

function createCompressWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/compress-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function CompressPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: CompressPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [level, setLevel] = useState<CompressionLevel>(DEFAULT);

  const run = useToolRun<CompressPdfOptions>({ tool: toolId, analytics: siteAnalytics, createWorker: createCompressWorker, deadlines });
  const canStart = run.phase === 'choosing' && selected !== undefined;

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], { level });
  };

  const downloaded = run.output?.[0];
  if (run.phase === 'done' && run.output !== undefined && downloaded !== undefined && selected !== undefined) {
    const report = compressionReport(selected.file.size, downloaded.bytes.byteLength);
    const before = sizeOf(report.originalBytes);
    const after = sizeOf(report.resultBytes);
    return (
      <>
        <section class="mp-compress__report" aria-labelledby="mp-compress-report">
          <h2 id="mp-compress-report" class="mp-overlay__legend">
            {t('tool.compress-pdf.ui.report.heading')}
          </h2>
          {report.unchanged ? (
            <p class="mp-overlay__note">{t('tool.compress-pdf.ui.report.none')}</p>
          ) : (
            <>
              <p class="mp-compress__sizes">
                <span>{t('tool.compress-pdf.ui.report.original', { size: t(before.id, { value: before.value }) })}</span>
                <span>{t('tool.compress-pdf.ui.report.result', { size: t(after.id, { value: after.value }) })}</span>
              </p>
              <p class="mp-compress__saved">
                {t('tool.compress-pdf.ui.report.saved', { percent: report.savedPercent })}
              </p>
            </>
          )}
        </section>
        <ResultDelivery
          documents={run.output}
          strings={toolResultStrings(toolId, 1)}
          summaryParams={{ count: 1 }}
          onStartOver={startOver}
        />
      </>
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

      <fieldset class="mp-overlay__fields" disabled={run.running}>
        <legend class="mp-overlay__legend">{t('tool.compress-pdf.ui.level.heading')}</legend>
        {LEVELS.map((choice) => (
          <label key={choice} class="mp-compress__level">
            <input
              type="radio"
              name="mp-compress-level"
              value={choice}
              checked={level === choice}
              onChange={() => {
                setLevel(choice);
                run.clearOutcome();
              }}
            />
            <span class="mp-compress__level-text">
              <span class="mp-overlay__label">{t(LEVEL_LABEL[choice].label)}</span>
              <span class="mp-overlay__note">{t(LEVEL_LABEL[choice].hint)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <p class="mp-overlay__note">{t('tool.compress-pdf.ui.note')}</p>

      {run.error === undefined ? null : <ErrorNotice error={run.error} />}
      {run.cancelled ? <p class="mp-cancelled">{t('progress.cancelled')}</p> : null}

      {run.running && run.progress !== undefined ? (
        <ProgressReport progress={run.progress} strings={toolProgressStrings(toolId)} onCancel={run.cancel} />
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
