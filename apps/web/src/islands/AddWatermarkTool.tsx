/**
 * Add watermark, as the user drives it — FR-109, UI-01, UI-02, UI-04, PR-12, FR-501.
 *
 * The one island in Batch B that handles two input files, and `sortInputs` is why it has a
 * test of its own: the watermark image is a second `InputDocument` rather than an option,
 * because `PlainOptions` rejects a `Uint8Array` and fifty megabytes of PNG in a structured
 * clone is the main-thread block PR-12 forbids.
 *
 * ## One intake, sorted by format
 *
 * Rather than two file pickers. The registry entry accepts three formats and two documents,
 * so a person can drop a PDF and a logo together and the island works out which is which —
 * by the format content inspection established (FR-220), never by the order they arrived in,
 * because a drop of two files has no order. The tool sorts its own inputs the same way for
 * the same reason, and the two agreeing is not a coincidence: both are answering "which of
 * these is the document".
 *
 * A second picker would have been more code, a second set of limits to pass, and a worse
 * gesture — and it would still have had to decide what to do when somebody dropped the PDF on
 * the logo picker.
 *
 * ## Why the image is kept when a text watermark is chosen
 *
 * Switching to text does not discard an image somebody has already added. They may be trying
 * both, and making them re-add the file to compare is the sort of thing that makes a tool
 * feel hostile. The tool is simply not told about it: `content.kind` decides, and an image
 * sent with a text watermark would be refused as a file selection.
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  OverlayPlacement,
  RegisteredToolId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import type { AddWatermarkOptions, WatermarkTiling } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  NO_PAGES,
  OverlayPositioner,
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
  type OverlayControl,
  type PageSelection,
  type Rejection,
} from '@misterpdf/ui';

import { renderPdfThumbnails } from '../thumbnails/render.js';
import { siteAnalytics } from '../analytics/site.js';

export interface AddWatermarkToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

/** The image formats FR-109 names, which is how an image is told from the document. */
const IMAGE_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['png', 'jpg']);

/** What one intake produced, sorted into the two roles this tool has. */
export interface WatermarkInputs {
  readonly document: AcceptedFile | undefined;
  readonly image: AcceptedFile | undefined;
}

/**
 * Sort accepted files into the document and the image.
 *
 * Exported for its own test. By format and never by position: a drop of two files has no
 * order, and the first of them being the PDF is luck rather than a property.
 *
 * Previous choices are carried in, so adding a logo to a route that already has a document
 * keeps the document — intake reports only what was just dropped.
 */
export function sortInputs(
  accepted: readonly AcceptedFile[],
  existing: WatermarkInputs,
): WatermarkInputs {
  const document = accepted.find((file) => file.format === 'pdf') ?? existing.document;
  const image = accepted.find((file) => IMAGE_FORMATS.includes(file.format)) ?? existing.image;
  return { document, image };
}

/** A watermark is positioned, faded, turned and resized: all five controls. */
const WATERMARK_CONTROLS: readonly OverlayControl[] = Object.freeze<OverlayControl[]>([
  'anchor',
  'offset',
  'opacity',
  'rotation',
  'scale',
]);

/** Faint, across the middle, leaning — which is what a watermark looks like. */
const DEFAULT_PLACEMENT: OverlayPlacement = Object.freeze({
  anchor: 'middle-centre',
  offsetXPt: 0,
  offsetYPt: 0,
  opacity: 0.2,
  rotationDegrees: 45,
  scale: 1,
});

const NO_REPEAT: WatermarkTiling = Object.freeze({ enabled: false, columns: 3, rows: 4 });

const DEFAULT_FONT_SIZE_PT = 48;
const FONT_SIZE_MIN = 4;
const FONT_SIZE_MAX = 72;
const TILE_MIN = 1;
const TILE_MAX = 20;

function createWatermarkWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/add-watermark.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function AddWatermarkTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: AddWatermarkToolProps): JSX.Element {
  const t = useText();
  const [inputs, setInputs] = useState<WatermarkInputs>({
    document: undefined,
    image: undefined,
  });
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);
  const [narrowed, setNarrowed] = useState(false);

  const [placement, setPlacement] = useState<OverlayPlacement>(DEFAULT_PLACEMENT);
  const [kind, setKind] = useState<'text' | 'image'>('text');
  const [text, setText] = useState('');
  const [fontSizePt, setFontSizePt] = useState(DEFAULT_FONT_SIZE_PT);
  const [tiling, setTiling] = useState<WatermarkTiling>(NO_REPEAT);

  const pages = usePageThumbnails({
    file: inputs.document?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<AddWatermarkOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createWatermarkWorker,
    deadlines,
  });

  const pageCount = pages.pageCount ?? 0;
  const shown = narrowed ? selection : selectEveryPage(pageCount);
  const marking = narrowed ? selection.pages.length : pageCount;

  const hasContent = kind === 'text' ? text.length > 0 : inputs.image !== undefined;
  const canStart =
    run.phase === 'choosing' && marking > 0 && inputs.document !== undefined && hasContent;

  const preview = pages.thumbnails.get(0);

  const onSelectionChange = useCallback((next: PageSelection): void => {
    setNarrowed(true);
    setSelection(next);
  }, []);

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      setInputs((current) => {
        const sorted = sortInputs(outcome.accepted, current);
        // A different document means different pages, so a selection made against the old one
        // means nothing. Adding only a logo leaves the selection alone.
        if (sorted.document !== current.document) {
          setSelection(NO_PAGES);
          setNarrowed(false);
        }
        return sorted;
      });
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  const startOver = (): void => {
    setInputs({ document: undefined, image: undefined });
    setRejections([]);
    setSelection(NO_PAGES);
    setNarrowed(false);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || inputs.document === undefined) return;
    setRejections([]);

    // The image travels as a second document, never as an option — and only when it is what
    // is being stamped, because the tool refuses an image it was not asked to use.
    const documents =
      kind === 'image' && inputs.image !== undefined
        ? [inputs.document, inputs.image]
        : [inputs.document];

    run.start(documents, {
      pages: narrowed ? selection.pages : 'all',
      placement,
      content: kind === 'text' ? { kind: 'text', text, fontSizePt } : { kind: 'image' },
      tiling,
    });
  };

  const numberFrom = (event: Event, fallback: number): number => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return fallback;
    return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fallback;
  };

  const textFrom = (event: Event, fallback: string): string => {
    const input = event.currentTarget;
    return input instanceof HTMLInputElement ? input.value : fallback;
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, marking)}
        summaryParams={{ count: marking }}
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

      <OverlayPositioner
        headingId="tool.add-watermark.ui.position.heading"
        placement={placement}
        onPlacementChange={setPlacement}
        page={preview}
        // A generous share of the page, because a watermark usually is one. The tool measures
        // the real text or image per page; this is the preview's stand-in for it.
        extent={{ widthFraction: 0.5, heightFraction: 0.12 }}
        markerShape="content"
        sampleText={kind === 'text' ? text : undefined}
        controls={WATERMARK_CONTROLS}
        disabled={run.running}
      >
        <fieldset class="mp-overlay__fields" disabled={run.running}>
          <legend class="mp-overlay__legend">{t('tool.add-watermark.ui.kind.heading')}</legend>
          <label class="mp-overlay__option">
            <input
              type="radio"
              name="watermark-kind"
              value="text"
              checked={kind === 'text'}
              onChange={() => setKind('text')}
            />
            <span class="mp-overlay__label">{t('tool.add-watermark.ui.kind.text')}</span>
          </label>
          <label class="mp-overlay__option">
            <input
              type="radio"
              name="watermark-kind"
              value="image"
              checked={kind === 'image'}
              onChange={() => setKind('image')}
            />
            <span class="mp-overlay__label">{t('tool.add-watermark.ui.kind.image')}</span>
          </label>
        </fieldset>

        {kind === 'text' ? (
          <>
            <label class="mp-overlay__field">
              <span class="mp-overlay__label">{t('tool.add-watermark.ui.text.label')}</span>
              <input
                type="text"
                value={text}
                placeholder={t('tool.add-watermark.ui.text.placeholder')}
                disabled={run.running}
                onInput={(event) => setText(textFrom(event, text))}
              />
            </label>
            <label class="mp-overlay__field">
              <span class="mp-overlay__label">{t('tool.add-watermark.ui.font-size')}</span>
              <input
                type="number"
                min={FONT_SIZE_MIN}
                max={FONT_SIZE_MAX}
                step={1}
                value={fontSizePt}
                disabled={run.running}
                onInput={(event) => setFontSizePt(numberFrom(event, fontSizePt))}
              />
            </label>
          </>
        ) : (
          <p class="mp-overlay__note">
            {inputs.image === undefined
              ? t('tool.add-watermark.ui.image.prompt')
              : t('tool.add-watermark.ui.image.chosen')}
          </p>
        )}

        <fieldset class="mp-overlay__fields" disabled={run.running}>
          <legend class="mp-overlay__legend">
            {t('tool.add-watermark.ui.tiling.heading')}
          </legend>
          <label class="mp-overlay__option">
            <input
              type="checkbox"
              checked={tiling.enabled}
              disabled={run.running}
              onChange={(event) =>
                setTiling({
                  ...tiling,
                  enabled:
                    event.currentTarget instanceof HTMLInputElement
                      ? event.currentTarget.checked
                      : tiling.enabled,
                })
              }
            />
            <span class="mp-overlay__label">{t('tool.add-watermark.ui.tiling.enabled')}</span>
          </label>
          {tiling.enabled ? (
            <>
              <label class="mp-overlay__field">
                <span class="mp-overlay__label">
                  {t('tool.add-watermark.ui.tiling.columns')}
                </span>
                <input
                  type="number"
                  min={TILE_MIN}
                  max={TILE_MAX}
                  step={1}
                  value={tiling.columns}
                  disabled={run.running}
                  onInput={(event) =>
                    setTiling({ ...tiling, columns: numberFrom(event, tiling.columns) })
                  }
                />
              </label>
              <label class="mp-overlay__field">
                <span class="mp-overlay__label">{t('tool.add-watermark.ui.tiling.rows')}</span>
                <input
                  type="number"
                  min={TILE_MIN}
                  max={TILE_MAX}
                  step={1}
                  value={tiling.rows}
                  disabled={run.running}
                  onInput={(event) =>
                    setTiling({ ...tiling, rows: numberFrom(event, tiling.rows) })
                  }
                />
              </label>
            </>
          ) : null}
        </fieldset>
      </OverlayPositioner>

      {/* The honest note, beside the control rather than only in the page copy below it: a
          watermark marks a copy and does not protect one, and somebody stamping a contract
          DRAFT before sending it out should know which of those they have got. */}
      <p class="mp-overlay__warning">{t('tool.add-watermark.ui.not-security')}</p>

      {kind === 'image' && inputs.image === undefined && inputs.document !== undefined ? (
        <p class="mp-overlay__note">{t('tool.add-watermark.ui.image.needed')}</p>
      ) : null}

      <PageSelector
        pageCount={pages.pageCount}
        thumbnails={pages.thumbnails}
        selection={shown}
        onSelectionChange={onSelectionChange}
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
