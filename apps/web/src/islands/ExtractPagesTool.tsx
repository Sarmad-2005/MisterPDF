/**
 * Extract pages, as the user drives it — FR-104, UI-01, UI-04, UI-05, PR-12, FR-501.
 *
 * The same shape as `RemovePagesTool` — see that file for what the four islands in Batch A
 * share and why — with the one thing this tool has that the others do not: a choice about the
 * shape of the output, and a second choice that only exists once the first has been made.
 *
 * ## Why the delivery control appears and disappears
 *
 * `output: 'single'` produces one document, so there is nothing to deliver separately and no
 * archive to offer. Showing a disabled delivery control on that path would be showing the user
 * a decision they are not being asked to make. Split's island does the same thing with its
 * range and interval fields for the same reason: a form that only shows what the current mode
 * needs is a form nobody has to read past.
 *
 * ## Why the two choices are separate controls and one options object
 *
 * `ExtractPagesOptions` is a union — `single` carries no delivery and no output bound,
 * `separate` carries both — so the component cannot hand the tool a combination that does not
 * exist. That is the same arrangement split uses for its three modes, and it is why the
 * assembly below is a small `switch`-shaped expression rather than an object with optional
 * fields.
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
import type { ExtractDelivery, ExtractPagesOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  NO_PAGES,
  PageSelector,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  blobOf,
  saveBlob,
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

export interface ExtractPagesToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  /**
   * The most documents one run may produce (INV-4, HW-02).
   *
   * Present on this island and absent from the other three in Batch A because the registry
   * says so: `outputShape: 'many-documents'` on the entry, which is what the mount reads to
   * decide the prop is needed at all (D-17).
   */
  readonly maxOutputDocuments: number;
  readonly toolId: RegisteredToolId;
}

/** Which shape of output the user has chosen. */
type OutputShape = ExtractPagesOptions['output'];

const SHAPES: readonly OutputShape[] = Object.freeze<OutputShape[]>(['single', 'separate']);
const DELIVERIES: readonly ExtractDelivery[] = Object.freeze<ExtractDelivery[]>([
  'files',
  'archive',
]);

/**
 * The words for each choice, written out rather than interpolated.
 *
 * A cast of the form `` t(`...${candidate}` as StringId) `` manufactures a key the catalogue
 * has never heard of as happily as a correct one, so a renamed key becomes an empty radio
 * label at runtime instead of a build failure. Written out, every key is checked.
 */
const SHAPE_STRINGS: Readonly<Record<OutputShape, { readonly label: StringId; readonly hint: StringId }>> =
  Object.freeze({
    single: {
      label: 'tool.extract-pages.ui.output.single',
      hint: 'tool.extract-pages.ui.output.single.hint',
    },
    separate: {
      label: 'tool.extract-pages.ui.output.separate',
      hint: 'tool.extract-pages.ui.output.separate.hint',
    },
  });

const DELIVERY_STRINGS: Readonly<Record<ExtractDelivery, StringId>> = Object.freeze({
  files: 'tool.extract-pages.ui.delivery.files',
  archive: 'tool.extract-pages.ui.delivery.archive',
});

function createExtractWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/extract-pages.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function ExtractPagesTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  maxOutputDocuments,
  toolId,
}: ExtractPagesToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);
  const [shape, setShape] = useState<OutputShape>('single');
  const [delivery, setDelivery] = useState<ExtractDelivery>('files');

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<ExtractPagesOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createExtractWorker,
    deadlines,
  });

  const chosen = selection.pages.length;
  const canStart = run.phase === 'choosing' && chosen > 0;

  const onIntake = useCallback((outcome: IntakeOutcome): void => {
    const first = outcome.accepted[0];
    if (first !== undefined) setSelected(first);
    setRejections(outcome.rejected);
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
    // The union is assembled here, which is the point of it being a union: there is no way to
    // send `single` with a delivery, or `separate` without an output bound.
    const options: ExtractPagesOptions =
      shape === 'single'
        ? { output: 'single', pages: selection.pages }
        : {
            output: 'separate',
            pages: selection.pages,
            delivery,
            maxDocuments: maxOutputDocuments,
          };
    run.start([selected], options);
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, chosen)}
        summaryParams={{ count: chosen }}
        onStartOver={startOver}
        // Separate pieces the user asked to have separately: packing them now would undo the
        // delivery choice they made. The archive option is there for the browser that prompts
        // once per file.
        //
        // Passed unconditionally, and that is correct on every path rather than merely
        // harmless: `ResultDelivery` only offers "download all" when there is more than one
        // document, and the other three paths — one PDF, an archive, a single extracted page —
        // all produce exactly one. There is no combination where this loop runs over something
        // the user asked to have packed.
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

      <fieldset class="mp-modes" disabled={run.running}>
        <legend class="mp-modes__legend">{t('tool.extract-pages.ui.output.heading')}</legend>
        {SHAPES.map((candidate) => (
          <label class="mp-modes__option" key={candidate}>
            <input
              type="radio"
              name="extract-output"
              value={candidate}
              checked={shape === candidate}
              onChange={() => setShape(candidate)}
            />
            <span class="mp-modes__label">{t(SHAPE_STRINGS[candidate].label)}</span>
            <span class="mp-modes__hint">{t(SHAPE_STRINGS[candidate].hint)}</span>
          </label>
        ))}
      </fieldset>

      {/* Only where there is something to deliver separately. See the heading. */}
      {shape === 'separate' ? (
        <fieldset class="mp-delivery" disabled={run.running}>
          <legend class="mp-delivery__legend">
            {t('tool.extract-pages.ui.delivery.heading')}
          </legend>
          {DELIVERIES.map((candidate) => (
            <label class="mp-delivery__option" key={candidate}>
              <input
                type="radio"
                name="extract-delivery"
                value={candidate}
                checked={delivery === candidate}
                onChange={() => setDelivery(candidate)}
              />
              <span class="mp-delivery__label">{t(DELIVERY_STRINGS[candidate])}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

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
