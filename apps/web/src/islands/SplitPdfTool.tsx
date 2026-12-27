/**
 * Split PDF, as the user drives it — FR-102, UI-01, UI-04, PR-12, FR-501.
 *
 * The one interactive thing on the route. Everything else about the page is a static
 * document (DC-01), and this is pre-rendered into it too: the intake markup, the UI-09
 * notice and the explanation are all in the HTML before any script runs. Hydration adds the
 * behaviour, not the content.
 *
 * ## What this owns, and what it does not
 *
 * It owns the state machine, the worker and the form. `packages/ui` owns how intake,
 * progress and errors look; `packages/tools-client` owns what splitting is. Neither knows
 * what a bundle is, which is why the worker URL, the deadlines and the output cap are here.
 * They arrive as props rather than being read from `packages/config` directly: this is
 * client code, and a browser bundle has only the `PUBLIC_`-prefixed part of the environment.
 * The route reads the configuration at build time and passes the numbers in.
 *
 * ## This is largely MergePdfTool, rewritten rather than shared
 *
 * The worker factory, the run sequence, the three outcomes, the rejection list and the
 * reason a failure keeps the selection are all merge's, line for line in places. Split is
 * built standalone on purpose, so that the abstraction the two want can be derived from two
 * real islands; `docs/duplication-report.md` is where that lands.
 *
 * What is genuinely different is in the middle: a single document rather than an ordered
 * list, a form whose answers change how many files come out, and a validation step on the
 * main thread before the run starts.
 *
 * ## Why a failure keeps the selection
 *
 * Documents are transferred to the worker, not cloned, because PR-12 allows no main-thread
 * block over 50ms. A transfer detaches the sender's buffers, so the selection holds a file
 * handle rather than contents and reads it at the start of each run. A split that fails on a
 * bad range therefore leaves the file in place: the user corrects the range and presses
 * again, instead of finding the file again.
 *
 * ## FR-501
 *
 * pdf-lib is 166KB over the wire and none of it is in this bundle. It is in the worker's,
 * and the worker is constructed when the user presses the action — so the engine downloads
 * on interaction, enforced by where the import lives rather than by a lazy call someone has
 * to remember to keep lazy. Only `import type` reaches `@misterpdf/tools-client` from here,
 * which `verbatimModuleSyntax` erases entirely.
 */

import { useCallback, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  createError,
  runToolInWorker,
  type FormatId,
  type OutputDocument,
  type StringId,
  type ToolError,
  type ToolProgress,
  type ToolRunDeadlines,
  type WorkerHostPort,
} from '@misterpdf/core';
import type { SplitDelivery, SplitPdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  readDocuments,
  useText,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type Rejection,
} from '@misterpdf/ui';

import { parsePageRanges } from './split/ranges.js';
import { SplitResult } from './split/SplitResult.js';

export interface SplitPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  /**
   * The most documents one run may produce (INV-4, HW-02).
   *
   * Passed to the tool as an option rather than held here, because the tool is the only
   * thing that knows how many pieces the options describe — that is a function of the page
   * count, which is not known until the document is parsed in the worker.
   */
  readonly maxOutputDocuments: number;
  /** The label on the primary action, keyed per tool (UI-01). */
  readonly actionLabelId: StringId;
}

/** Where the run has got to. Not a failure state: a failure is an error beside a file. */
type Phase = 'choosing' | 'running' | 'done';

/** Which of FR-102's three divisions the user has chosen. */
export type Mode = SplitPdfOptions['mode'];

const MODES: readonly Mode[] = Object.freeze<Mode[]>(['ranges', 'interval', 'bookmarks']);

/**
 * A `Worker` as the bridge holds it.
 *
 * `packages/core` describes the port structurally and names no DOM type, so that one bridge
 * serves the browser, the server tier (FR-601) and the tests. A real `Worker` does
 * everything `WorkerHostPort` asks for; the cast is because `postMessage`'s transfer list is
 * `readonly ArrayBufferLike[]` on one side and `Transferable[]` on the other, which no
 * amount of structural typing reconciles.
 */
function createSplitWorker(): WorkerHostPort {
  // `new URL(..., import.meta.url)` is what makes the bundler emit the worker as its own
  // chunk, which is the whole of FR-501 here: pdf-lib is in that chunk and it is fetched on
  // this call, not on page load.
  const worker = new Worker(new URL('../workers/split-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

/**
 * The options the tool will be given, or the refusal the user should see instead.
 *
 * Validated on the main thread, before a worker is created, because a mistyped range is not
 * worth a worker and a 166KB download. The kinds produced here are the same kinds the tool
 * produces for the same mistakes, so a range that is merely out of bounds — which only the
 * worker can know, since only it has the page count — reads identically to one that was
 * never a range at all (UI-10).
 *
 * Exported for its own tests. The component around it is not tested — this project installs
 * no DOM renderer and merge's island is untested for the same reason — so pulling the one
 * part with a decision in it out into a function is what makes that decision testable at all.
 */
export function optionsFrom(
  mode: Mode,
  rangeText: string,
  intervalText: string,
  delivery: SplitDelivery,
  maxDocuments: number,
): { readonly options: SplitPdfOptions } | { readonly error: ToolError } {
  switch (mode) {
    case 'ranges': {
      const ranges = parsePageRanges(rangeText);
      if (ranges === undefined) {
        return { error: createError('InvalidInput', { expectation: 'page-range' }) };
      }
      return { options: { mode: 'ranges', ranges, delivery, maxDocuments } };
    }
    case 'interval': {
      // Read strictly rather than with `Number.parseInt`, which takes `3abc` as 3 and would
      // turn a typo into a plausible wrong answer.
      const trimmed = intervalText.trim();
      const pagesPerFile = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
      if (!Number.isSafeInteger(pagesPerFile) || pagesPerFile < 1) {
        return { error: createError('InvalidInput', { expectation: 'numeric-value' }) };
      }
      return { options: { mode: 'interval', pagesPerFile, delivery, maxDocuments } };
    }
    case 'bookmarks':
      // Nothing to validate: the cut points are in the document, which is why this is the
      // one mode that can only fail in the worker.
      return { options: { mode: 'bookmarks', delivery, maxDocuments } };
  }
}

export function SplitPdfTool({
  acceptedFormats,
  limits,
  deadlines,
  maxOutputDocuments,
  actionLabelId,
}: SplitPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [mode, setMode] = useState<Mode>('ranges');
  const [rangeText, setRangeText] = useState('');
  const [intervalText, setIntervalText] = useState('1');
  const [delivery, setDelivery] = useState<SplitDelivery>('files');
  const [phase, setPhase] = useState<Phase>('choosing');
  const [progress, setProgress] = useState<ToolProgress | undefined>(undefined);
  const [error, setError] = useState<ToolError | undefined>(undefined);
  const [cancelled, setCancelled] = useState(false);
  const [output, setOutput] = useState<readonly OutputDocument[] | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);

  const running = phase === 'running';
  const canStart = phase === 'choosing' && selected !== undefined;

  const onIntake = useCallback((outcome: IntakeOutcome): void => {
    // One document, so a new file replaces the old one rather than joining it. This is the
    // registry's `minimumDocuments: 1` as a behaviour: there is no ordering to arrange and
    // no second file to wait for.
    const first = outcome.accepted[0];
    if (first !== undefined) {
      setSelected(first);
    }
    setRejections(outcome.rejected);
    // A fresh drop clears the last run's outcome: the user has moved on from it.
    setError(undefined);
    setCancelled(false);
  }, []);

  const reset = (): void => {
    setSelected(undefined);
    setRejections([]);
    setOutput(undefined);
    setError(undefined);
    setCancelled(false);
    setProgress(undefined);
    setPhase('choosing');
  };

  const start = (): void => {
    if (selected === undefined || phase !== 'choosing') return;

    const prepared = optionsFrom(mode, rangeText, intervalText, delivery, maxOutputDocuments);
    if ('error' in prepared) {
      // Refused before a worker exists. The file stays, the typed range stays, and the
      // message says what to correct.
      setError(prepared.error);
      return;
    }

    const abort = new AbortController();
    controller.current = abort;
    setPhase('running');
    setError(undefined);
    setCancelled(false);
    setRejections([]);
    // Reading the file is the first thing a run does and the only part the bridge's
    // deadlines do not cover, so it is reported rather than left as a blank pause.
    setProgress({ determinacy: 'indeterminate', stage: 'load' });

    void (async (): Promise<void> => {
      const documents = await readDocuments([selected]);

      if (abort.signal.aborted) {
        setPhase('choosing');
        setProgress(undefined);
        setCancelled(true);
        return;
      }

      const outcome = await runToolInWorker(createSplitWorker, {
        input: { documents },
        options: prepared.options,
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
          // Not a failure, so it does not get an error. The file is untouched.
          setCancelled(true);
          setPhase('choosing');
          return;
        case 'failed':
          // The file survives, because the selection holds a handle rather than contents.
          // The user corrects the range, or chooses another mode, and presses again.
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
    return <SplitResult documents={output} onStartOver={reset} />;
  }

  return (
    <div class="mp-tool">
      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={0}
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

      {selected === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t('split.file.heading')}</h2>
          <p class="mp-chosen__name">{selected.name}</p>
        </section>
      )}

      <fieldset class="mp-modes" disabled={running}>
        <legend class="mp-modes__legend">{t('split.mode.heading')}</legend>
        {MODES.map((candidate) => (
          <label class="mp-modes__option" key={candidate}>
            <input
              type="radio"
              name="split-mode"
              value={candidate}
              checked={mode === candidate}
              onChange={() => {
                setMode(candidate);
                // The last refusal was about the previous mode's input, so it no longer
                // describes anything the user can see.
                setError(undefined);
              }}
            />
            <span class="mp-modes__label">{t(`split.mode.${candidate}` as StringId)}</span>
            <span class="mp-modes__hint">{t(`split.mode.${candidate}.hint` as StringId)}</span>
          </label>
        ))}
      </fieldset>

      {mode === 'ranges' ? (
        <p class="mp-field">
          <label class="mp-field__label" for="split-ranges">
            {t('split.ranges.label')}
          </label>
          <input
            id="split-ranges"
            class="mp-field__input"
            type="text"
            inputMode="numeric"
            value={rangeText}
            disabled={running}
            onInput={(event) => setRangeText(event.currentTarget.value)}
          />
          <span class="mp-field__hint">{t('split.ranges.example')}</span>
        </p>
      ) : null}

      {mode === 'interval' ? (
        <p class="mp-field">
          <label class="mp-field__label" for="split-interval">
            {t('split.interval.label')}
          </label>
          <input
            id="split-interval"
            class="mp-field__input"
            type="number"
            min={1}
            step={1}
            value={intervalText}
            disabled={running}
            onInput={(event) => setIntervalText(event.currentTarget.value)}
          />
        </p>
      ) : null}

      <fieldset class="mp-delivery" disabled={running}>
        <legend class="mp-delivery__legend">{t('split.delivery.heading')}</legend>
        {(['files', 'archive'] as const).map((candidate) => (
          <label class="mp-delivery__option" key={candidate}>
            <input
              type="radio"
              name="split-delivery"
              value={candidate}
              checked={delivery === candidate}
              onChange={() => setDelivery(candidate)}
            />
            <span class="mp-delivery__label">{t(`split.delivery.${candidate}` as StringId)}</span>
          </label>
        ))}
      </fieldset>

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
