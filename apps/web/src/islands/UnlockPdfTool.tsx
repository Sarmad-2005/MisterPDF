/**
 * Unlock PDF, as the user drives it — FR-117, LEG-04, UI-01, UI-04, UI-10, UI-11, FR-501.
 *
 * One file, one password field, and two sentences that are a requirement rather than a courtesy.
 *
 * ## LEG-04, rendered here as well as on the route
 *
 * LEG-04 asks the route to state that the user must supply the document password and must be
 * authorised to remove the protection. The generated route already carries that in its page
 * copy, which is what a search engine indexes and what somebody reads before they begin — and it
 * is also the part a person who scrolled straight to the form has not read. So both statements
 * are rendered beside the field as well: `authorisation` says the protection is not yours to
 * remove unless it is, and `no-recovery` says plainly that a forgotten password cannot be
 * recovered, which is what most of the people arriving here are hoping for.
 *
 * Neither is a control, neither is conditional, and neither is behind a disclosure. They are
 * visible whether or not a file has been chosen.
 *
 * ## Why there is no "try again" affordance
 *
 * A wrong password produces `PasswordIncorrect`, which `ErrorNotice` renders with its cause and
 * its corrective action like any other failure, and the field keeps what was typed so it can be
 * corrected. What is deliberately absent is anything that counts attempts, suggests variations,
 * or presents retrying as a mechanism — the tool makes one attempt with the one password it was
 * given, and the interface should not imply there is a second kind of attempt available.
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  RegisteredToolId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import type { UnlockPdfOptions } from '@misterpdf/tools-client';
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

export interface UnlockPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

function createUnlockPdfWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/unlock-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function UnlockPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: UnlockPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [password, setPassword] = useState('');

  const run = useToolRun<UnlockPdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createUnlockPdfWorker,
    deadlines,
  });

  const selectedBytes = selected?.sizeBytes ?? 0;
  const canStart = run.phase === 'choosing' && selected !== undefined && password.length > 0;

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      // One document, so a new file replaces the old one. `accepted` holds at most one, because
      // the route declares `maximumDocuments: 1` and intake refuses the rest (D-6).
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
    // The password goes with it. It is the user's secret and has no reason to survive a
    // finished run in a field somebody may walk away from.
    setPassword('');
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], { password });
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, run.output.length)}
        summaryParams={{ count: run.output.length }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div class="mp-tool">
      {/*
        LEG-04, above the file picker rather than below the button. Somebody who should not be
        removing this protection should meet the sentence before they choose the file, not after
        they have the result.
      */}
      <p class="mp-overlay__note">{t('tool.unlock-pdf.ui.authorisation')}</p>
      <p class="mp-overlay__note">{t('tool.unlock-pdf.ui.no-recovery')}</p>

      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={selectedBytes}
        maximumDocuments={maximumDocuments}
        selectedCount={selected === undefined ? 0 : 1}
        onIntake={onIntake}
        disabled={run.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {selected === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <p class="mp-chosen__name">{selected.name}</p>
        </section>
      )}

      <section class="mp-overlay__fields">
        <h3 class="mp-overlay__legend">{t('tool.unlock-pdf.ui.password.heading')}</h3>
        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.unlock-pdf.ui.password.label')}</span>
          <input
            type="password"
            autocomplete="off"
            value={password}
            disabled={run.running}
            onInput={(event) => {
              const input = event.currentTarget;
              if (input instanceof HTMLInputElement) setPassword(input.value);
              // The last refusal was about the previous password, so it no longer describes
              // anything the user can see.
              run.clearOutcome();
            }}
          />
        </label>
        <p class="mp-overlay__note">{t('tool.unlock-pdf.ui.password.hint')}</p>
        {password.length === 0 ? (
          <p class="mp-overlay__note">{t('tool.unlock-pdf.ui.password.needed')}</p>
        ) : null}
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
