/**
 * Flatten PDF, as the user drives it — FR-120, UI-01, UI-04, UI-10, UI-11, FR-501.
 *
 * One file, one choice of what to flatten, and one sentence saying it cannot be undone.
 *
 * ## Why the warning is always on screen
 *
 * Every other client tool in the product produces something the user can throw away and redo
 * from the same input. This one does not: the fields stop being fields, and no one can get them
 * back from the output. The sentence is therefore rendered unconditionally, above the choice
 * rather than beside the button, because the moment to read it is before deciding what to
 * flatten and not after pressing the only button on the page.
 *
 * It is a statement and not a confirmation dialogue. The user keeps their original — the tool
 * cannot touch it, which is the whole of INV-6 — so the worst case is a download they do not
 * use, and a modal in front of a free utility costs more than it saves (UI-01).
 *
 * ## Why the choice is radio buttons and not checkboxes
 *
 * Because `FlattenTarget` is one choice with three members rather than two independent
 * switches, and the type says so for a reason — see the tool module. Two checkboxes would let
 * the user clear both and leave the interface explaining why a button is greyed out.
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
import type { FlattenPdfOptions, FlattenTarget } from '@misterpdf/tools-client';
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

export interface FlattenPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

/**
 * The three choices, in the order they are offered.
 *
 * A list rather than three written-out inputs, so that the label and the value cannot drift
 * apart and a fourth member of `FlattenTarget` would be a type error here rather than a radio
 * button nobody added.
 */
const TARGETS: readonly { readonly value: FlattenTarget; readonly label: StringId }[] =
  Object.freeze([
    { value: 'everything', label: 'tool.flatten-pdf.ui.target.everything' },
    { value: 'form-fields', label: 'tool.flatten-pdf.ui.target.form-fields' },
    { value: 'annotations', label: 'tool.flatten-pdf.ui.target.annotations' },
  ]);

function createFlattenPdfWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/flatten-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function FlattenPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: FlattenPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [target, setTarget] = useState<FlattenTarget>('everything');

  const run = useToolRun<FlattenPdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createFlattenPdfWorker,
    deadlines,
  });

  const selectedBytes = selected?.sizeBytes ?? 0;
  const canStart = run.phase === 'choosing' && selected !== undefined;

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
    // The choice survives. It is a preference about documents rather than about this document,
    // and somebody flattening a stack of forms is making the same choice each time.
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], { target });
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
      {/* See the heading: before the choice, not beside the button. */}
      <p class="mp-overlay__note">{t('tool.flatten-pdf.ui.irreversible')}</p>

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
        <h3 class="mp-overlay__legend">{t('tool.flatten-pdf.ui.target.heading')}</h3>
        {TARGETS.map((choice) => (
          <label key={choice.value} class="mp-overlay__field mp-overlay__field--choice">
            <input
              type="radio"
              name="flatten-target"
              value={choice.value}
              checked={target === choice.value}
              disabled={run.running}
              onChange={() => {
                setTarget(choice.value);
                run.clearOutcome();
              }}
            />
            <span class="mp-overlay__label">{t(choice.label)}</span>
          </label>
        ))}
        <p class="mp-overlay__note">{t('tool.flatten-pdf.ui.target.note')}</p>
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
