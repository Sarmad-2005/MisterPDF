/**
 * Rotate PDF, as the user drives it — FR-106, UI-01, UI-04, PR-12, FR-501.
 *
 * The same shape as `RemovePagesTool` — see that file for what the four islands in Batch A
 * share — with two differences, both of which come from FR-106 saying "selected or all pages".
 *
 * ## Why this route starts with everything selected
 *
 * It is the only one of the four that does. The overwhelmingly common use of a rotation tool
 * is a whole scanned document that opens sideways, and making that user press select-all first
 * would be making them do the tool's job. The other three are destructive or structural in a
 * way that makes an empty start correct: nobody opens Remove pages wanting to remove all of
 * them.
 *
 * The tool is told `'all'` rather than a list of every index when nothing has been narrowed,
 * which is what that option exists for — the one place that knows how many pages there are is
 * inside the worker.
 *
 * ## Why the turn is three buttons rather than a dial
 *
 * `QuarterTurns` is `1 | 2 | 3`, because a PDF page dictionary cannot hold anything else, and
 * the labels say "left", "right" and "upside down" because nobody thinks in quarter turns.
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
import type { QuarterTurns, RotatePagesOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  NO_PAGES,
  PageSelector,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  selectEveryPage,
  toolActionId,
  toolProgressStrings,
  toolResultStrings,
  toolSelectionHeadingId,
  usePageThumbnails,
  useText,
  useToolRun,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type PageSelection,
  type Rejection,
} from '@misterpdf/ui';

import { renderPdfThumbnails } from '../thumbnails/render.js';
import { siteAnalytics } from '../analytics/site.js';

export interface RotatePagesToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

const TURNS: readonly QuarterTurns[] = Object.freeze<QuarterTurns[]>([3, 1, 2]);

/**
 * What each turn is called.
 *
 * Written out rather than interpolated, so a renamed key is a build failure rather than an
 * empty button. Ordered left, right, upside down — which is how the buttons read, not how the
 * numbers sort.
 */
const TURN_STRINGS: Readonly<Record<QuarterTurns, StringId>> = Object.freeze({
  3: 'tool.rotate-pages.ui.turn.left',
  1: 'tool.rotate-pages.ui.turn.right',
  2: 'tool.rotate-pages.ui.turn.half',
});

function createRotateWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/rotate-pages.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function RotatePagesTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: RotatePagesToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);
  // Whether the user has narrowed the selection themselves. Until they do, the whole document
  // is turned — see the heading for why this route is the one that starts that way.
  const [narrowed, setNarrowed] = useState(false);
  const [quarterTurns, setQuarterTurns] = useState<QuarterTurns>(1);

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<RotatePagesOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createRotateWorker,
    deadlines,
  });

  const pageCount = pages.pageCount ?? 0;
  // What the grid shows lit: every page until the user narrows it. The grid is told the
  // selection rather than inferring a default, so that pressing a single page narrows from
  // everything to that page in one step, which is what the user meant by pressing it.
  const shown = narrowed ? selection : selectEveryPage(pageCount);
  const turning = narrowed ? selection.pages.length : pageCount;
  const canStart = run.phase === 'choosing' && turning > 0;

  const onSelectionChange = useCallback((next: PageSelection): void => {
    setNarrowed(true);
    setSelection(next);
  }, []);

  const onIntake = useCallback((outcome: IntakeOutcome): void => {
    const first = outcome.accepted[0];
    if (first !== undefined) setSelected(first);
    setRejections(outcome.rejected);
    setSelection(NO_PAGES);
    setNarrowed(false);
    run.clearOutcome();
  }, [run]);

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setSelection(NO_PAGES);
    setNarrowed(false);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], {
      // `'all'` rather than a list of every index: the worker is the one place that knows how
      // many pages there are, and a 4,000-page scan should not need 4,000 numbers to say so.
      pages: narrowed ? selection.pages : 'all',
      quarterTurns,
    });
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, turning)}
        summaryParams={{ count: turning }}
        onStartOver={startOver}
      />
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

      {pages.failure === undefined ? null : <ErrorNotice error={pages.failure} />}
      {pages.drawing ? <p class="mp-pages__drawing">{t('pages.drawing')}</p> : null}

      <PageSelector
        pageCount={pages.pageCount}
        thumbnails={pages.thumbnails}
        selection={shown}
        onSelectionChange={onSelectionChange}
        headingId={toolSelectionHeadingId(toolId)}
        disabled={run.running}
      />

      <fieldset class="mp-turns" disabled={run.running}>
        <legend class="mp-turns__legend">{t('tool.rotate-pages.ui.turn.heading')}</legend>
        {TURNS.map((candidate) => (
          <label class="mp-turns__option" key={candidate}>
            <input
              type="radio"
              name="rotate-turn"
              value={candidate}
              checked={quarterTurns === candidate}
              onChange={() => setQuarterTurns(candidate)}
            />
            <span class="mp-turns__label">{t(TURN_STRINGS[candidate])}</span>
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
