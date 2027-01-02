/**
 * Remove pages, as the user drives it — FR-103, UI-01, UI-04, PR-12, FR-501.
 *
 * The first of Batch A's four islands and the one the other three are shaped like. Everything
 * except the options is shared: intake is `FileIntake`, the run lifecycle is `useToolRun`, the
 * grid is `PageSelector`, the selection arithmetic is `packages/ui`'s, and the result screen
 * and the error notice are the same components merge and split use.
 *
 * What is left here is what is genuinely this tool's: a selection with no further options at
 * all, and an action that stays unavailable until at least one page is chosen and at least one
 * is left over.
 *
 * ## Two engines, two chunks, neither on page load
 *
 * pdf-lib is in the worker's chunk and fetched when the worker is constructed, on the first
 * press. pdf.js is in the thumbnail renderer's chunk and fetched when a file is dropped. Both
 * are FR-501 and both are arranged by where the code lives: only `import type` reaches
 * `@misterpdf/tools-client` from here, which `verbatimModuleSyntax` erases, and the renderer
 * is behind a dynamic import inside `../thumbnails/render.ts`.
 *
 * ## Why removing every page is stopped here as well as in the tool
 *
 * The tool refuses it, because a programmatic caller can ask (FR-601). The interface stops it
 * earlier, by keeping the action unavailable, because a refusal the user could have been
 * spared is a refusal that should have been an affordance (UI-10).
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
import type { RemovePagesOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  NO_PAGES,
  PageSelector,
  ProgressReport,
  RejectionList,
  ResultDelivery,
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

export interface RemovePagesToolProps {
  readonly acceptedFormats: readonly FormatId[];
  /** One document (D-6). A new drop replaces the chosen file rather than joining it. */
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  /** The longest edge of a page thumbnail, in CSS pixels (INV-4, DC-09). */
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

function createRemoveWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/remove-pages.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function RemovePagesTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: RemovePagesToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<RemovePagesOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createRemoveWorker,
    deadlines,
  });

  const chosen = selection.pages.length;
  const pageCount = pages.pageCount ?? 0;
  // At least one page chosen, and at least one left over. The second half is the affordance
  // that spares the user the tool's refusal.
  const canStart = run.phase === 'choosing' && chosen > 0 && chosen < pageCount;

  const onIntake = useCallback((outcome: IntakeOutcome): void => {
    const first = outcome.accepted[0];
    if (first !== undefined) setSelected(first);
    setRejections(outcome.rejected);
    // A new file has new pages, so the old selection means nothing. `usePageThumbnails`
    // restarts on the same change.
    setSelection(NO_PAGES);
    run.clearOutcome();
  }, [run]);

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setSelection(NO_PAGES);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], { pages: selection.pages });
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        // The count is the pages removed, which is what the user chose — not the pages in
        // the document they got back.
        strings={toolResultStrings(toolId, chosen)}
        summaryParams={{ count: chosen }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div class="mp-tool">
      {/* Both zeroes: a new drop replaces the chosen file rather than joining it. */}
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
        selection={selection}
        onSelectionChange={setSelection}
        headingId={toolSelectionHeadingId(toolId)}
        disabled={run.running}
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
