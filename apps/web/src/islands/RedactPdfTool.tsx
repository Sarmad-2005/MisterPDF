/**
 * Redact PDF, as the user drives it — FR-122, UI-01, UI-04, UI-07, UI-10, PR-12, FR-501.
 *
 * Intake, a page to mark, the areas marked so far, two sentences that say what this does and
 * what it does not, the run lifecycle, and result delivery.
 *
 * ## One page at a time, drawn large
 *
 * The user has to read a line to decide whether to remove it, so the page being marked is drawn
 * at the width it is shown at (`thumbnails/page.ts`) rather than taken from a grid of
 * thumbnails. Marks are kept per page as the user moves between pages, and listed together
 * underneath — every mark, on every page, each with a real button to remove it, which is also
 * the keyboard's way to undo one (UI-07).
 *
 * ## The two sentences
 *
 * Next to the button rather than only in the page copy, because they are the two things a
 * person redacting a document most needs to know at the moment they act: that redacted pages
 * become pictures, and that the document's properties, bookmarks and attachments are not
 * touched. Both are true of the tool, and either could be the thing that matters to this user.
 *
 * ## Why `regionsFrom` is exported
 *
 * It is the island's one decision — turning the marks into the options the tool is given — and
 * the component around it cannot be tested without a DOM renderer, which is not installed. The
 * convention `cropBoxFrom` and `optionsFrom` already follow.
 *
 * > FR-122, UI-01, UI-04, UI-07, UI-10, PR-12, FR-501, HW-02
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  FractionalBox,
  MaximumDocuments,
  RegisteredToolId,
  ToolError,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import { createError, isToolError, ToolErrorException } from '@misterpdf/core';
import type { RedactionRegion, RedactPdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  RegionDrawer,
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
  type PageThumbnail,
  type Rejection,
} from '@misterpdf/ui';

import { renderPdfPage } from '../thumbnails/page.js';
import { siteAnalytics } from '../analytics/site.js';

export interface RedactPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  /** The smallest the page is drawn at, before the preview has been measured. */
  readonly thumbnailEdgePx: number;
  readonly maxOutputBytes: number;
  readonly toolId: RegisteredToolId;
}

/** The marks, keyed by zero-based page. */
export type MarksByPage = ReadonlyMap<number, readonly FractionalBox[]>;

/**
 * The regions the tool is given, pages ascending, each page's marks in the order drawn.
 *
 * Exported for its own test. The order matters only for reading the options back; the tool
 * groups by page itself.
 */
export function regionsFrom(marks: MarksByPage): RedactionRegion[] {
  return [...marks.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([pageIndex, boxes]) => boxes.map((box) => ({ pageIndex, box })));
}

/** How many pages carry at least one mark: what the result sentence counts. */
export function markedPageCount(marks: MarksByPage): number {
  return [...marks.values()].filter((boxes) => boxes.length > 0).length;
}

function createRedactWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/redact-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

/** The page preview's state. */
interface Preview {
  readonly picture: PageThumbnail | undefined;
  readonly pageCount: number | undefined;
  readonly failure: ToolError | undefined;
  readonly drawing: boolean;
}

const NO_PREVIEW: Preview = { picture: undefined, pageCount: undefined, failure: undefined, drawing: false };

export function RedactPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  maxOutputBytes,
  toolId,
}: RedactPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [marks, setMarks] = useState<MarksByPage>(new Map());
  const [preview, setPreview] = useState<Preview>(NO_PREVIEW);
  const frameRef = useRef<HTMLDivElement>(null);

  const run = useToolRun<RedactPdfOptions>({ tool: toolId, analytics: siteAnalytics, createWorker: createRedactWorker, deadlines });

  // Draw the page being marked whenever the file or the page changes, at the width it is shown
  // at. The previous picture's object URL is revoked when the next one replaces it, and when
  // the island goes away.
  useEffect(() => {
    if (selected === undefined) {
      setPreview(NO_PREVIEW);
      return undefined;
    }
    const controller = new AbortController();
    const shownWidth = frameRef.current?.clientWidth ?? 0;
    const widthPx = Math.max(thumbnailEdgePx, Math.ceil(shownWidth * window.devicePixelRatio));
    setPreview((previous) => ({ ...previous, failure: undefined, drawing: true }));

    let made: string | undefined;
    renderPdfPage({ file: selected.file, page: pageIndex, widthPx, signal: controller.signal }).then(
      (drawn) => {
        made = drawn.picture.source;
        setPreview({ picture: drawn.picture, pageCount: drawn.pageCount, failure: undefined, drawing: false });
      },
      (thrown: unknown) => {
        if (controller.signal.aborted) return;
        const failure =
          thrown instanceof ToolErrorException
            ? thrown.error
            : isToolError(thrown)
              ? thrown
              : createError('Internal', {});
        setPreview({ ...NO_PREVIEW, failure });
      },
    );

    return () => {
      controller.abort();
      if (made !== undefined) URL.revokeObjectURL(made);
    };
  }, [selected, pageIndex, thumbnailEdgePx]);

  const regions = regionsFrom(marks);
  const pagesMarked = markedPageCount(marks);
  const canStart = run.phase === 'choosing' && selected !== undefined && regions.length > 0;
  const pageCount = preview.pageCount ?? 0;

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const first = outcome.accepted[0];
      if (first !== undefined) {
        setSelected(first);
        setPageIndex(0);
        setMarks(new Map());
      }
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  const addMark = (box: FractionalBox): void => {
    setMarks((current) => {
      const next = new Map(current);
      next.set(pageIndex, [...(current.get(pageIndex) ?? []), box]);
      return next;
    });
    run.clearOutcome();
  };

  const removeMark = (page: number, position: number): void => {
    setMarks((current) => {
      const next = new Map(current);
      const remaining = (current.get(page) ?? []).filter((_box, index) => index !== position);
      if (remaining.length === 0) next.delete(page);
      else next.set(page, remaining);
      return next;
    });
    run.clearOutcome();
  };

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setPageIndex(0);
    setMarks(new Map());
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], { regions, maxOutputBytes });
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, pagesMarked)}
        summaryParams={{ count: pagesMarked }}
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

      {selected === undefined ? null : (
        <section class="mp-redact" aria-labelledby="mp-redact-heading">
          <h2 id="mp-redact-heading" class="mp-overlay__legend">
            {t(toolSelectionHeadingId(toolId))}
          </h2>

          {preview.failure === undefined ? null : <ErrorNotice error={preview.failure} />}

          {pageCount > 1 ? (
            <label class="mp-overlay__field">
              <span class="mp-overlay__label">{t('tool.redact-pdf.ui.page.label')}</span>
              <select
                class="mp-form__select"
                value={String(pageIndex)}
                disabled={run.running}
                onChange={(event) => {
                  const select = event.currentTarget;
                  if (select instanceof HTMLSelectElement) setPageIndex(Number(select.value));
                }}
              >
                {Array.from({ length: pageCount }, (_unused, index) => (
                  <option key={index} value={String(index)}>
                    {t('tool.redact-pdf.ui.page.option', { page: index + 1 })}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <h3 class="mp-overlay__legend">{t('tool.redact-pdf.ui.draw.heading')}</h3>
          <p class="mp-overlay__note">{t('tool.redact-pdf.ui.draw.hint')}</p>
          {preview.drawing ? <p class="mp-pages__drawing">{t('tool.redact-pdf.ui.drawing-page')}</p> : null}

          <div ref={frameRef} class="mp-redact__frame">
            <RegionDrawer
              page={preview.drawing ? undefined : preview.picture}
              regions={marks.get(pageIndex) ?? []}
              onAdd={addMark}
              disabled={run.running}
            />
          </div>

          <h3 class="mp-overlay__legend">{t('tool.redact-pdf.ui.marked.heading')}</h3>
          {regions.length === 0 ? (
            <p class="mp-overlay__note">{t('tool.redact-pdf.ui.marked.none')}</p>
          ) : (
            <ul class="mp-redact__marks">
              {[...marks.entries()]
                .sort(([a], [b]) => a - b)
                .flatMap(([page, boxes]) =>
                  boxes.map((_box, position) => (
                    <li key={`${String(page)}-${String(position)}`} class="mp-redact__mark">
                      <button
                        type="button"
                        class="mp-redact__goto"
                        disabled={run.running}
                        onClick={() => setPageIndex(page)}
                      >
                        {t('tool.redact-pdf.ui.marked.item', { page: page + 1, position: position + 1 })}
                      </button>
                      <button
                        type="button"
                        class="mp-button"
                        disabled={run.running}
                        onClick={() => removeMark(page, position)}
                      >
                        {t('region-drawer.remove')}
                      </button>
                    </li>
                  )),
                )}
            </ul>
          )}

          <p class="mp-overlay__warning">{t('tool.redact-pdf.ui.pictures')}</p>
          <p class="mp-overlay__warning">{t('tool.redact-pdf.ui.not-removed')}</p>
        </section>
      )}

      {run.error === undefined ? null : <ErrorNotice error={run.error} />}
      {run.cancelled ? <p class="mp-cancelled">{t('progress.cancelled')}</p> : null}

      {run.running && run.progress !== undefined ? (
        <ProgressReport progress={run.progress} strings={toolProgressStrings(toolId)} onCancel={run.cancel} />
      ) : (
        <>
          {selected !== undefined && regions.length === 0 ? (
            <p class="mp-overlay__note">{t('tool.redact-pdf.ui.needed')}</p>
          ) : null}
          <button
            type="button"
            class="mp-button mp-button--primary mp-button--action"
            disabled={!canStart}
            onClick={start}
          >
            {t(toolActionId(toolId))}
          </button>
        </>
      )}
    </div>
  );
}
