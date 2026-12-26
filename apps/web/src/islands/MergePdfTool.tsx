/**
 * Merge PDF, as the user drives it — FR-101, UI-01, UI-04, PR-12, FR-501.
 *
 * The one interactive thing on the route. Everything else about the page is a static
 * document (DC-01), and this is pre-rendered into it too: its intake markup, the UI-09
 * notice and the explanation are all in the HTML before any script runs. Hydration adds the
 * behaviour, not the content.
 *
 * ## What this owns, and what it does not
 *
 * It owns the state machine and the worker. `packages/ui` owns how things look, and
 * `packages/tools-client` owns what merging is; neither knows what a bundle is, which is why
 * the worker URL and the deadlines are here. The deadlines arrive as props rather than being
 * read from `packages/config` directly: this file is client code, and `packages/config`
 * reads the environment, of which a browser bundle has only the `PUBLIC_`-prefixed part. The
 * route reads the configuration at build time and passes the numbers in, which is also the
 * honest shape of DC-09 for a statically pre-rendered tier.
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
 * block over 50ms (see the bridge). A transfer detaches the sender's buffers, so the
 * selection deliberately holds file handles rather than contents and reads them at the start
 * of each run. A merge that fails on a damaged file therefore leaves the selection intact:
 * the user removes the one file and presses again, instead of starting over.
 */

import { useCallback, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  runToolInWorker,
  type FormatId,
  type OutputDocument,
  type StringId,
  type ToolError,
  type ToolProgress,
  type ToolRunDeadlines,
  type WorkerHostPort,
} from '@misterpdf/core';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  ResultDelivery,
  SelectionList,
  moveItem,
  readDocuments,
  removeItem,
  useText,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type Rejection,
} from '@misterpdf/ui';

export interface MergePdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly minimumDocuments: number;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  /** The label on the primary action, keyed per tool (UI-01). */
  readonly actionLabelId: StringId;
}

/** Where the run has got to. Not a failure state: a failure is an error beside a selection. */
type Phase = 'choosing' | 'running' | 'done';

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
  limits,
  deadlines,
  actionLabelId,
}: MergePdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<readonly AcceptedFile[]>([]);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [phase, setPhase] = useState<Phase>('choosing');
  const [progress, setProgress] = useState<ToolProgress | undefined>(undefined);
  const [error, setError] = useState<ToolError | undefined>(undefined);
  const [cancelled, setCancelled] = useState(false);
  const [output, setOutput] = useState<readonly OutputDocument[] | undefined>(undefined);
  const [inputCount, setInputCount] = useState(0);
  const controller = useRef<AbortController | undefined>(undefined);

  const selectedBytes = selected.reduce((total, entry) => total + entry.sizeBytes, 0);
  const running = phase === 'running';
  const canStart = phase === 'choosing' && selected.length >= minimumDocuments;

  const onIntake = useCallback((outcome: IntakeOutcome): void => {
    setSelected((current) => [...current, ...outcome.accepted]);
    setRejections(outcome.rejected);
    // A fresh drop clears the last run's outcome: the user has moved on from it.
    setError(undefined);
    setCancelled(false);
  }, []);

  const reset = (): void => {
    setSelected([]);
    setRejections([]);
    setOutput(undefined);
    setError(undefined);
    setCancelled(false);
    setProgress(undefined);
    setPhase('choosing');
  };

  const start = (): void => {
    if (!canStart) return;

    const abort = new AbortController();
    controller.current = abort;
    setPhase('running');
    setError(undefined);
    setCancelled(false);
    setRejections([]);
    setInputCount(selected.length);
    // Reading the files is the first thing a run does and the only part the bridge's
    // deadlines do not cover, so it is reported rather than left as a blank pause.
    setProgress({ determinacy: 'indeterminate', stage: 'load' });

    void (async (): Promise<void> => {
      const documents = await readDocuments(selected);

      if (abort.signal.aborted) {
        setPhase('choosing');
        setProgress(undefined);
        setCancelled(true);
        return;
      }

      const outcome = await runToolInWorker(createMergeWorker, {
        input: { documents },
        options: {},
        deadlines,
        onProgress: setProgress,
        signal: abort.signal,
      });

      controller.current = undefined;
      setProgress(undefined);

      switch (outcome.status) {
        case 'completed':
          setOutput(outcome.output.documents);
          setPhase('done');
          return;
        case 'aborted':
          // Not a failure, so it does not get an error. The selection is untouched.
          setCancelled(true);
          setPhase('choosing');
          return;
        case 'failed':
          // The selection survives, because it holds file handles rather than contents. The
          // user removes the file the message is about and presses again.
          setError(outcome.error);
          setPhase('choosing');
          return;
      }
    })();
  };

  const cancel = (): void => {
    controller.current?.abort();
  };

  if (phase === 'done' && output !== undefined) {
    return <ResultDelivery documents={output} inputCount={inputCount} onStartOver={reset} />;
  }

  return (
    <div class="mp-tool">
      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={selectedBytes}
        onIntake={onIntake}
        disabled={running}
      />

      {rejections.length > 0 ? (
        <section class="mp-rejections">
          <h2 class="mp-rejections__heading">{t('rejection.heading')}</h2>
          {rejections.map((rejection) => (
            <ErrorNotice
              key={`${rejection.name}:${rejection.error.kind}`}
              error={rejection.error}
              subject={rejection.name}
            />
          ))}
          <button
            type="button"
            class="mp-button mp-button--quiet"
            onClick={() => setRejections([])}
          >
            {t('rejection.dismiss')}
          </button>
        </section>
      ) : null}

      <SelectionList
        documents={selected}
        minimumDocuments={minimumDocuments}
        disabled={running}
        onReorder={(from, to) => setSelected((current) => moveItem(current, from, to))}
        onRemove={(index) => setSelected((current) => removeItem(current, index))}
        onClear={() => setSelected([])}
      />

      {error === undefined ? null : <ErrorNotice error={error} />}
      {cancelled ? <p class="mp-cancelled">{t('progress.cancelled')}</p> : null}

      {running && progress !== undefined ? (
        <ProgressReport progress={progress} onCancel={cancel} />
      ) : (
        <button
          type="button"
          class="mp-button mp-button--primary mp-button--action"
          disabled={!canStart}
          onClick={start}
        >
          {t(actionLabelId)}
        </button>
      )}
    </div>
  );
}
