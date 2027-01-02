/**
 * Merge PDF, as the user drives it — FR-101, UI-01, UI-04, PR-12, FR-501.
 *
 * The one interactive thing on the route. Everything else about the page is a static
 * document (DC-01), and this is pre-rendered into it too: its intake markup, the UI-09
 * notice and the explanation are all in the HTML before any script runs. Hydration adds the
 * behaviour, not the content.
 *
 * ## What is left here, after the kernel
 *
 * The worker, the selection, and the arrangement of the screen. The run lifecycle is
 * `useToolRun` in `packages/ui` — reading the files, the abort check between reading and
 * running, the three outcomes, clearing progress, keeping the selection on a failure — and
 * every one of those lines was written identically in the split island. What stays is what
 * is actually merge's: an *ordered* list of files, which is the one choice a merge user
 * makes, and the affordance that tells them to add a second one.
 *
 * ## FR-501
 *
 * pdf-lib is 166KB over the wire and none of it is in this bundle. It is in the worker's,
 * and the worker is constructed when the user presses the action — so the engine downloads
 * on interaction, which is what FR-501 asks for, enforced by where the import lives rather
 * than by a lazy call someone has to remember to keep lazy.
 *
 * ## Why a failure keeps the selection
 *
 * Documents are transferred to the worker, not cloned, because PR-12 allows no main-thread
 * block over 50ms. A transfer detaches the sender's buffers, so the selection deliberately
 * holds file handles rather than contents and reads them at the start of each run. A merge
 * that fails on a damaged file therefore leaves the selection intact: the user removes the
 * one file and presses again, instead of starting over.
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
import type { MergePdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  SelectionList,
  moveItem,
  removeItem,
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

export interface MergePdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  /**
   * The fewest documents the route offers the operation for — FR-101, D-17.
   *
   * Read twice, deliberately: by the affordance that keeps the action unavailable until the
   * selection is long enough, and by the tool, as an option. The second is what makes the
   * bound the registry declares the bound that is actually enforced — before D-17 it reached
   * the interface and stopped there, so "two or more" was a greyed-out button and nothing
   * else.
   */
  readonly minimumDocuments: number;
  /** The most documents the route accepts (D-6). Unbounded here: the ceiling is bytes. */
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  /**
   * Which registry entry this island is serving — D-16.
   *
   * One prop in place of the `actionLabelId` it replaces, and it buys four: the action
   * label, the heading over the selection, the two stage names and the result screen's
   * sentences are all `tool.<id>.*` keys derived from it. Passing the words individually
   * was tolerable at one key and would have been five props by the time this tool had a
   * sibling.
   *
   * `'merge-pdf'` is what the mount passes, from the entry it is rendering. Typed as the
   * registry's own union rather than a string, so a mount cannot name a tool that is not
   * in it.
   */
  readonly toolId: RegisteredToolId;
}

/**
 * A `Worker` as the bridge holds it.
 *
 * `packages/core` describes the port structurally and names no DOM type, so that one bridge
 * serves the browser, the server tier (FR-601) and the tests. A real `Worker` does everything
 * `WorkerHostPort` asks for; the cast is because `postMessage`'s transfer list is
 * `readonly ArrayBufferLike[]` on one side and `Transferable[]` on the other, which no
 * amount of structural typing reconciles.
 */
function createMergeWorker(): WorkerHostPort {
  // `new URL(..., import.meta.url)` is what makes the bundler emit the worker as its own
  // chunk, which is the whole of FR-501 here: pdf-lib is in that chunk and it is fetched on
  // this call, not on page load.
  const worker = new Worker(new URL('../workers/merge-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function MergePdfTool({
  acceptedFormats,
  minimumDocuments,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: MergePdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<readonly AcceptedFile[]>([]);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const run = useToolRun<MergePdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createMergeWorker,
    deadlines,
  });

  const selectedBytes = selected.reduce((total, entry) => total + entry.sizeBytes, 0);
  const canStart = run.phase === 'choosing' && selected.length >= minimumDocuments;

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      setSelected((current) => [...current, ...outcome.accepted]);
      setRejections(outcome.rejected);
      // A fresh drop clears the last run's outcome: the user has moved on from it.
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
    // The user's one choice is the order of the input, and it is expressed as the order of
    // `selected` rather than as a permutation in the options. What the options carry is the
    // route's bound (D-17): the same number the button above obeys, so a run that somehow
    // started with too few documents is refused by the tool with the kind the interface
    // renders rather than producing a merge nobody asked for.
    run.start(selected, { minimumDocuments });
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        // The count is what went in, not what came out: merge always produces one document,
        // and "merged 1 file into one document" is not the sentence about three files.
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
