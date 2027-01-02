/**
 * Organize pages, as the user drives it — FR-105, UI-01, UI-04, UI-07, PR-12, FR-501.
 *
 * The same shape as `RemovePagesTool` — see that file for what the four islands in Batch A
 * share — with one real difference: the grid is `PageArranger` rather than `PageSelector`,
 * because this is the one tool in the batch that asks for an order rather than a set.
 *
 * ## The order is state here, and it is the only state
 *
 * There is no selection on this route. The arrangement starts as the document's own order, as
 * soon as the page count is known, and every drag replaces it. That is also exactly what the
 * tool is given, so there is no translation step between what the user arranged and what is
 * sent — which is the same property merge gets from using the order of its input.
 *
 * ## Why the action is available immediately
 *
 * Saving a document in the order it is already in produces a copy of itself, which the tool
 * accepts for the reason merge accepts one document. There is nothing to refuse, so there is
 * nothing to grey the button out for: the only states this route has are "no file yet" and
 * "ready".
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
import type { OrganizePagesOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  PageArranger,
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
  type Rejection,
} from '@misterpdf/ui';

import { renderPdfThumbnails } from '../thumbnails/render.js';
import { siteAnalytics } from '../analytics/site.js';

export interface OrganizePagesToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

function createOrganizeWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/organize-pages.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function OrganizePagesTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: OrganizePagesToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  // The arrangement the user has made, or `undefined` while it is still the document's own.
  // Two states rather than one so that a page count arriving after a drag cannot overwrite it.
  const [arranged, setArranged] = useState<readonly number[] | undefined>(undefined);

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<OrganizePagesOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createOrganizeWorker,
    deadlines,
  });

  // The document's own order until the user has moved something. Derived rather than written
  // into state on the page count arriving, because an effect that seeds state from a prop is
  // the standard way to get a frame where the two disagree.
  const order =
    arranged ??
    (pages.pageCount === undefined
      ? undefined
      : Array.from({ length: pages.pageCount }, (_unused, index) => index));

  const canStart = run.phase === 'choosing' && order !== undefined && order.length > 0;

  const onIntake = useCallback((outcome: IntakeOutcome): void => {
    const first = outcome.accepted[0];
    if (first !== undefined) setSelected(first);
    setRejections(outcome.rejected);
    // A new file has new pages, so an arrangement of the old one's is meaningless.
    setArranged(undefined);
    run.clearOutcome();
  }, [run]);

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setArranged(undefined);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined || order === undefined) return;
    setRejections([]);
    run.start([selected], { order });
  };

  if (run.phase === 'done' && run.output !== undefined) {
    const count = order?.length ?? 0;
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, count)}
        summaryParams={{ count }}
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

      <PageArranger
        order={order}
        thumbnails={pages.thumbnails}
        onOrderChange={setArranged}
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
