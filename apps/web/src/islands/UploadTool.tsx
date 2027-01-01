/**
 * A server-tier tool, as the visitor drives it — FR-200, FR-202, FR-204, FR-206, UI-01,
 * UI-04, UI-05, UI-10.
 *
 * One island for every server-tier tool, because nothing in it depends on which tool it is:
 * one file in, one button, the job's progress, and the result. Everything that does differ —
 * the formats, the words, the operation the file is sent to — arrives from the registry entry
 * by way of the mount, so a fourth conversion is a registry entry, catalogue copy, an API
 * operation and a mount file, and nothing here. The client tools each have their own island
 * because each has its own options; these have none.
 *
 * No worker and no engine: the work is the server's (FR-227), so this bundle is intake, a
 * fetch loop and the result screen.
 */

import { useCallback, useMemo, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type { FormatId, MaximumDocuments, RegisteredToolId } from '@misterpdf/core';
import {
  ErrorNotice,
  JobProgress,
  RejectionList,
  ResultDelivery,
  UploadIntake,
  toolActionId,
  toolResultStrings,
  toolSelectionHeadingId,
  useServerJob,
  useText,
  type IntakeLimits,
  type Rejection,
  type ServerJobSettings,
  type UploadFile,
  type UploadOutcome,
} from '@misterpdf/ui';

export interface UploadToolProps {
  readonly toolId: RegisteredToolId;
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly outputFormat: FormatId;
  /** The upload cap (FR-221), as both the per-file and the total limit. */
  readonly maxUploadBytes: number;
  readonly server: ServerJobSettings;
}

export function UploadTool({
  toolId,
  acceptedFormats,
  maximumDocuments,
  outputFormat,
  maxUploadBytes,
  server,
}: UploadToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<UploadFile<File> | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);

  const limits: IntakeLimits = useMemo(
    () => ({ maxFileBytes: maxUploadBytes, maxTotalBytes: maxUploadBytes }),
    [maxUploadBytes],
  );
  const jobOptions = useMemo(
    () => ({ tool: toolId, settings: server, acceptedFormats, outputFormat }),
    [toolId, server, acceptedFormats, outputFormat],
  );
  const job = useServerJob(jobOptions);

  const canStart = job.phase === 'choosing' && selected !== undefined;

  const onIntake = useCallback(
    (outcome: UploadOutcome<File>): void => {
      // One document, so a new file replaces the old one (D-6).
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      job.clearOutcome();
    },
    [job],
  );

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    job.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    job.start(selected);
  };

  if (job.phase === 'done' && job.output !== undefined) {
    return (
      <ResultDelivery
        documents={job.output}
        strings={toolResultStrings(toolId, job.output.length)}
        summaryParams={{ count: job.output.length }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div class="mp-tool">
      <UploadIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        maximumDocuments={maximumDocuments}
        selectedBytes={0}
        selectedCount={0}
        onIntake={onIntake}
        disabled={job.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {selected === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <p class="mp-chosen__name">{selected.name}</p>
        </section>
      )}

      {job.error === undefined ? null : <ErrorNotice error={job.error} />}
      {job.cancelled ? <p class="mp-cancelled">{t('job.cancelled')}</p> : null}

      {job.running ? (
        <JobProgress tool={toolId} stage={job.stage} onCancel={job.cancel} />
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
