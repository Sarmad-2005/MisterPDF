/**
 * Split PDF, as the user drives it — FR-102, UI-01, UI-04, PR-12, FR-501.
 *
 * The one interactive thing on the route. Everything else about the page is a static
 * document (DC-01), and this is pre-rendered into it too: the intake markup, the UI-09
 * notice and the explanation are all in the HTML before any script runs. Hydration adds the
 * behaviour, not the content.
 *
 * ## What is left here, after the kernel
 *
 * The worker, the form, and the one decision that happens on the main thread. The run
 * lifecycle is `useToolRun` in `packages/ui`, the rejection list and the result screen are
 * shared components, and the page-range parser is in `packages/core` beside the bounds
 * check that validates what it produced.
 *
 * What stays is what is genuinely split's: a single document rather than an ordered list, a
 * form whose answers change how many files come out, and `optionsFrom` — the step that
 * turns three form controls into one options object, or into a refusal, before a worker
 * exists.
 *
 * ## Why validation happens here at all
 *
 * A mistyped range is not worth a worker and a 166KB engine download. The kinds produced
 * here are the same kinds the tool produces for the same mistakes, so a range that is
 * merely out of bounds — which only the worker can know, since only it has the page count —
 * reads identically to one that was never a range at all (UI-10).
 *
 * ## FR-501
 *
 * pdf-lib is 166KB over the wire and none of it is in this bundle. It is in the worker's,
 * and the worker is constructed when the user presses the action. Only `import type`
 * reaches `@misterpdf/tools-client` from here, which `verbatimModuleSyntax` erases
 * entirely.
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  createError,
  parsePageRanges,
  type FormatId,
  type MaximumDocuments,
  type OutputDocument,
  type RegisteredToolId,
  type StringId,
  type ToolError,
  type ToolRunDeadlines,
  type WorkerHostPort,
} from '@misterpdf/core';
import type { SplitDelivery, SplitPdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  blobOf,
  saveBlob,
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
  type ResultStrings,
} from '@misterpdf/ui';
import { siteAnalytics } from '../analytics/site.js';

export interface SplitPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  /**
   * The most documents the route accepts (D-6).
   *
   * One, and it is what makes a drop of five files report four rejections instead of
   * quietly keeping the first. The component passes a selected count of zero regardless,
   * because a new drop replaces the chosen file rather than joining it.
   */
  readonly maximumDocuments: MaximumDocuments;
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
  /**
   * Which registry entry this island is serving — D-16.
   *
   * See `MergePdfTool` for why one identifier replaced the action label it used to be
   * handed: the action, the heading over the chosen file, the stage names and the result
   * sentences are all `tool.<id>.*` keys derived from it.
   *
   * Split's own form is keyed literally rather than through this, because those words have
   * no counterpart on another route — see `SplitUiStringId`.
   */
  readonly toolId: RegisteredToolId;
}

/** Which of FR-102's three divisions the user has chosen. */
export type Mode = SplitPdfOptions['mode'];

const MODES: readonly Mode[] = Object.freeze<Mode[]>(['ranges', 'interval', 'bookmarks']);

/** How the two delivery choices are offered (UI-05). */
const DELIVERIES: readonly SplitDelivery[] = Object.freeze<SplitDelivery[]>(['files', 'archive']);

/**
 * The words for each mode and each delivery, written out — FR-102, UI-11.
 *
 * A table rather than `` t(`split.mode.${candidate}` as StringId) ``, which is what these
 * three call sites were. The cast was the problem: it manufactures an identifier the
 * catalogue has never heard of just as happily as a correct one, so a renamed key became an
 * empty radio label at runtime instead of a build failure. Written out, every key is checked,
 * and a mode added to `SplitPdfOptions` stops this file compiling until it has words.
 */
const MODE_STRINGS: Readonly<Record<Mode, { readonly label: StringId; readonly hint: StringId }>> =
  Object.freeze({
    ranges: {
      label: 'tool.split-pdf.ui.mode.ranges',
      hint: 'tool.split-pdf.ui.mode.ranges.hint',
    },
    interval: {
      label: 'tool.split-pdf.ui.mode.interval',
      hint: 'tool.split-pdf.ui.mode.interval.hint',
    },
    bookmarks: {
      label: 'tool.split-pdf.ui.mode.bookmarks',
      hint: 'tool.split-pdf.ui.mode.bookmarks.hint',
    },
  });

const DELIVERY_STRINGS: Readonly<Record<SplitDelivery, StringId>> = Object.freeze({
  files: 'tool.split-pdf.ui.delivery.files',
  archive: 'tool.split-pdf.ui.delivery.archive',
});

/**
 * The two shared controls split has a better word for — D-16.
 *
 * Overrides rather than additions: `toolResultStrings` supplies the shared sentence to every
 * other tool, so the cost of split's wording is two keys on split's route and nothing
 * anywhere else. "Download all" says no ZIP here because on this route the archive is a
 * delivery option the user has already chosen; the shared default says "as a ZIP" because
 * packing one is what it does.
 */
const RESULT_OVERRIDES: Partial<ResultStrings> = Object.freeze({
  downloadAll: 'tool.split-pdf.ui.result.download-all',
  startOver: 'tool.split-pdf.ui.result.start-over',
});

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
 * Exported for its own tests. The component around it is not tested — this project installs
 * no DOM renderer — so pulling the one part with a decision in it out into a function is
 * what makes that decision testable at all. The run lifecycle used to be in the same
 * position and is now in `packages/ui`, where it is tested properly.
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

/**
 * Which summary the result screen shows.
 *
 * Three sentences, because three things can have happened and the user asked for one of
 * them on purpose: one archive, one piece, or several. Telling them which they got is how
 * they know the delivery option took effect.
 */
function resultStringsFor(
  toolId: RegisteredToolId,
  documents: readonly OutputDocument[],
): ResultStrings {
  // One document that is a ZIP is the archive the user asked for, not a split that produced
  // a single piece — the two are the same length and a different sentence.
  const archived = documents.length === 1 && documents[0]?.format === 'zip';
  // The heading and the two plural summaries are `tool.split-pdf.ui.*` keys the derivation
  // already found. Only the archive sentence is split's alone, because no other tool offers
  // the choice that produces it.
  return toolResultStrings(
    toolId,
    documents.length,
    archived
      ? { ...RESULT_OVERRIDES, summary: 'tool.split-pdf.ui.result.summary.archive' }
      : RESULT_OVERRIDES,
  );
}

export function SplitPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  maxOutputDocuments,
  toolId,
}: SplitPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [mode, setMode] = useState<Mode>('ranges');
  const [rangeText, setRangeText] = useState('');
  const [intervalText, setIntervalText] = useState('1');
  const [delivery, setDelivery] = useState<SplitDelivery>('files');
  const run = useToolRun<SplitPdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createSplitWorker,
    deadlines,
  });

  const canStart = run.phase === 'choosing' && selected !== undefined;

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      // One document, so a new file replaces the old one rather than joining it: there is no
      // ordering to arrange and no second file to wait for.
      //
      // `accepted` holds at most one, because the route declares `maximumDocuments: 1` and
      // intake refuses the rest (D-6). Before that bound was on the registry this line was
      // the bound: a drop of five files kept the first and discarded four without a word,
      // which is the failure UI-10 is about.
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      // A fresh drop clears the last run's outcome: the user has moved on from it.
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
    if (selected === undefined || run.phase !== 'choosing') return;

    const prepared = optionsFrom(mode, rangeText, intervalText, delivery, maxOutputDocuments);
    if ('error' in prepared) {
      // Refused before a worker exists. The file stays, the typed range stays, and the
      // message says what to correct.
      run.refuse(prepared.error);
      return;
    }

    setRejections([]);
    run.start([selected], prepared.options);
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={resultStringsFor(toolId, run.output)}
        summaryParams={{ count: run.output.length }}
        onStartOver={startOver}
        // A loop over the per-document download rather than a second packaging step: the
        // pieces are already what the user asked for, and packing them now would undo the
        // delivery choice they made. A browser may prompt once per file, which is why the
        // archive option exists.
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
      {/*
        Both zeroes say the same thing: a new drop replaces the chosen file rather than
        joining it, so neither its bytes nor its slot counts against what is arriving.
      */}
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

      {selected === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <p class="mp-chosen__name">{selected.name}</p>
        </section>
      )}

      <fieldset class="mp-modes" disabled={run.running}>
        <legend class="mp-modes__legend">{t('tool.split-pdf.ui.mode.heading')}</legend>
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
                run.clearOutcome();
              }}
            />
            <span class="mp-modes__label">{t(MODE_STRINGS[candidate].label)}</span>
            <span class="mp-modes__hint">{t(MODE_STRINGS[candidate].hint)}</span>
          </label>
        ))}
      </fieldset>

      {mode === 'ranges' ? (
        <p class="mp-field">
          <label class="mp-field__label" for="split-ranges">
            {t('tool.split-pdf.ui.ranges.label')}
          </label>
          <input
            id="split-ranges"
            class="mp-field__input"
            type="text"
            inputMode="numeric"
            value={rangeText}
            disabled={run.running}
            onInput={(event) => setRangeText(event.currentTarget.value)}
          />
          <span class="mp-field__hint">{t('tool.split-pdf.ui.ranges.example')}</span>
        </p>
      ) : null}

      {mode === 'interval' ? (
        <p class="mp-field">
          <label class="mp-field__label" for="split-interval">
            {t('tool.split-pdf.ui.interval.label')}
          </label>
          <input
            id="split-interval"
            class="mp-field__input"
            type="number"
            min={1}
            step={1}
            value={intervalText}
            disabled={run.running}
            onInput={(event) => setIntervalText(event.currentTarget.value)}
          />
        </p>
      ) : null}

      <fieldset class="mp-delivery" disabled={run.running}>
        <legend class="mp-delivery__legend">{t('tool.split-pdf.ui.delivery.heading')}</legend>
        {DELIVERIES.map((candidate) => (
          <label class="mp-delivery__option" key={candidate}>
            <input
              type="radio"
              name="split-delivery"
              value={candidate}
              checked={delivery === candidate}
              onChange={() => setDelivery(candidate)}
            />
            <span class="mp-delivery__label">{t(DELIVERY_STRINGS[candidate])}</span>
          </label>
        ))}
      </fieldset>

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
