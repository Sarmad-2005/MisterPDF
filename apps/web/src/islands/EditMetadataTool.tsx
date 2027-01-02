/**
 * Edit metadata, as the user drives it — FR-121, UI-01, UI-04, UI-10, UI-11, FR-501.
 *
 * The only route in the client tier that reads the document before the user asks for anything.
 *
 * ## Why it reads, and what happens while it does
 *
 * "Edit" is a promise about what is there now. Four empty boxes above a save button would be a
 * different tool — one that overwrites whatever the document said with whatever the user did not
 * type — so choosing a file starts a read, and the boxes fill with the document's own answers.
 * The read is a worker away (see `../metadata/read.ts` for why it is not simply a function call),
 * so there is a moment in between, and that moment is stated rather than hidden: a sentence while
 * it is happening, and the fields disabled until it has.
 *
 * A read that fails is rendered as a failure, through the same `ErrorNotice` a run uses. A
 * damaged or encrypted document refuses at the read, which is strictly better than refusing after
 * the user has typed a title into it.
 *
 * ## Why the two actions are a choice and not two buttons
 *
 * UI-01 allows one primary action per route. Removing everything is not a second route — it is
 * the same operation with nothing in the fields, and the registry has one entry for it — so it is
 * a choice above the button rather than a button of its own. Choosing it disables the four fields
 * instead of clearing them, because somebody who changes their mind should get their typing back.
 *
 * ## Why clearing a box removes a detail
 *
 * Because that is what a user means by clearing a box, and because the alternative is a document
 * reporting an empty title, which readers show as an empty caption rather than falling back to
 * the file name. `tool.edit-metadata.ui.unchanged` says so under the fields; the tool module's
 * `writeMetadata` is where it happens.
 */

import { useCallback, useEffect, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  RegisteredToolId,
  StringId,
  ToolError,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import type { DocumentMetadata, EditMetadataOptions, MetadataField } from '@misterpdf/tools-client';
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

import { EMPTY_METADATA, readMetadataInWorker } from '../metadata/read.js';
import { siteAnalytics } from '../analytics/site.js';

export interface EditMetadataToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

/**
 * The four boxes, in the order they are offered, each with its label.
 *
 * A list rather than four written-out inputs, so a fifth member of `MetadataField` would be a
 * type error here rather than a box nobody added.
 */
const FIELDS: readonly { readonly field: MetadataField; readonly label: StringId }[] =
  Object.freeze([
    { field: 'title', label: 'tool.edit-metadata.ui.title' },
    { field: 'author', label: 'tool.edit-metadata.ui.author' },
    { field: 'subject', label: 'tool.edit-metadata.ui.subject' },
    { field: 'keywords', label: 'tool.edit-metadata.ui.keywords' },
  ]);

function createEditMetadataWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/edit-metadata.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function EditMetadataTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: EditMetadataToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [metadata, setMetadata] = useState<DocumentMetadata>(EMPTY_METADATA);
  const [stripping, setStripping] = useState(false);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<ToolError | undefined>(undefined);

  const run = useToolRun<EditMetadataOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createEditMetadataWorker,
    deadlines,
  });

  const selectedBytes = selected?.sizeBytes ?? 0;
  const canStart = run.phase === 'choosing' && selected !== undefined && !reading;

  // The read, when the chosen file changes. An effect rather than part of the intake handler so
  // that the abort is tied to the file: choosing a second document while the first is still being
  // parsed cancels the first read instead of racing it into the fields.
  useEffect(() => {
    if (selected === undefined) return undefined;

    const controller = new AbortController();
    setReading(true);
    setReadError(undefined);

    void selected.file
      .arrayBuffer()
      .then((buffer: ArrayBuffer) =>
        readMetadataInWorker(new Uint8Array(buffer), controller.signal),
      )
      .then(
        (found: DocumentMetadata) => {
          if (controller.signal.aborted) return;
          setMetadata(found);
          setReading(false);
        },
        (thrown: unknown) => {
          if (controller.signal.aborted) return;
          setMetadata(EMPTY_METADATA);
          setReading(false);
          setReadError(errorOf(thrown));
        },
      );

    return () => controller.abort();
  }, [selected]);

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
    // The fields belonged to the document that has just been dealt with, so they go with it.
    setMetadata(EMPTY_METADATA);
    setStripping(false);
    setReadError(undefined);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], stripping ? { action: 'strip' } : { action: 'write', metadata });
  };

  const setField = (field: MetadataField, value: string): void => {
    setMetadata((current) => ({ ...current, [field]: value }));
    run.clearOutcome();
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

      {reading ? <p class="mp-overlay__note">{t('tool.edit-metadata.ui.reading')}</p> : null}

      <section class="mp-overlay__fields">
        <h3 class="mp-overlay__legend">{t('tool.edit-metadata.ui.fields.heading')}</h3>

        {FIELDS.map((entry) => (
          <label key={entry.field} class="mp-overlay__field">
            <span class="mp-overlay__label">{t(entry.label)}</span>
            <input
              type="text"
              value={metadata[entry.field]}
              disabled={run.running || reading || stripping}
              onInput={(event) => {
                const input = event.currentTarget;
                if (input instanceof HTMLInputElement) setField(entry.field, input.value);
              }}
            />
          </label>
        ))}

        <p class="mp-overlay__note">{t('tool.edit-metadata.ui.keywords.hint')}</p>
        <p class="mp-overlay__note">{t('tool.edit-metadata.ui.unchanged')}</p>

        <label class="mp-overlay__field mp-overlay__field--choice">
          <input
            type="checkbox"
            checked={stripping}
            disabled={run.running}
            onChange={(event) => {
              const input = event.currentTarget;
              // The fields are disabled rather than cleared, so changing your mind gives back
              // what you typed.
              if (input instanceof HTMLInputElement) setStripping(input.checked);
              run.clearOutcome();
            }}
          />
          <span class="mp-overlay__label">{t('tool.edit-metadata.ui.action.strip')}</span>
        </label>
        {stripping ? (
          <p class="mp-overlay__note">{t('tool.edit-metadata.ui.strip.note')}</p>
        ) : null}
      </section>

      {readError === undefined ? null : <ErrorNotice error={readError} />}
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

/**
 * The kind behind a rejected read.
 *
 * `readMetadataInWorker` rejects with a `ToolErrorException`, whose `error` is the kind. Anything
 * else reaching here is a bug of ours rather than a fault of the document, and is rendered as
 * one — the alternative is a thrown value nothing renders and a user looking at an unchanged
 * screen (REL-03, UI-10).
 */
function errorOf(thrown: unknown): ToolError {
  const error: unknown = (thrown as { readonly error?: unknown } | null)?.error;
  if (typeof error === 'object' && error !== null && 'kind' in error) return error as ToolError;
  return { kind: 'Internal', detail: {} } as ToolError;
}
