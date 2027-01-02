/**
 * Sign PDF, as the user drives it — FR-118, UI-01, UI-04, UI-07, UI-10, UI-11, FR-501.
 *
 * Assembly from pieces that already exist, which is the point of the checkpoint this batch sits
 * at. The page grid's thumbnails feed `OverlayPositioner` exactly as they do for a watermark; the
 * file intake sorts a PDF from an image exactly as Add watermark's does; the signature boxes come
 * from the shared read bridge and the AcroForm reader FR-119 built. The one new interface piece is
 * `SignaturePad`, which is shared in `packages/ui` because nothing in it names the operation.
 *
 * ## Three ways to make a signature, one thing the tool receives
 *
 * A drawn signature and an uploaded one are both pictures, and the tool takes a picture as a
 * second document. So the pad's PNG goes through `acceptFiles` like a dropped file — content
 * inspection and the size limits included (FR-220) — and from there on a drawing and an upload
 * are the same input. A typed signature is an option, because it is the person's own typing.
 *
 * ## Two places to put it
 *
 * Where the person puts it, with the positioner, on the page they choose — the last page by
 * default, because that is where signatures go. Or, where the document has a signature box, in
 * that box, sized to fit: offered only when the read found one, so a document without one shows
 * no choice that changes nothing.
 *
 * ## What it says beside the button
 *
 * That this is a picture of a signature and not a digital one. "Sign" promises more than this
 * delivers, and the person most likely to be misled is the one being asked to sign something that
 * matters; the sentence sits beside the action rather than only in the page copy below it.
 */

import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  createError,
  type FormatId,
  type MaximumDocuments,
  type OverlayPlacement,
  type RegisteredToolId,
  type ToolError,
  type ToolRunDeadlines,
  type WorkerHostPort,
} from '@misterpdf/core';
import type { FormField, FormInventory, SignPdfOptions } from '@misterpdf/tools-client';
import {
  acceptFiles,
  ErrorNotice,
  FileIntake,
  OverlayPositioner,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  SignaturePad,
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
  type Rejection,
} from '@misterpdf/ui';

import { readDocumentFormInWorker } from '../forms/read.js';
import { imageExtentOn, textExtentOn } from '../signing/extent.js';
import { renderPdfThumbnails } from '../thumbnails/render.js';
import { siteAnalytics } from '../analytics/site.js';

export interface SignPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

type Method = 'draw' | 'type' | 'upload';

/** The image formats a signature picture may be. */
const IMAGE_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['png', 'jpg']);
/** What the pad's drawing is accepted as. */
const DRAWN_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['png']);
/** The name the drawing travels under. Never shown; the output is named after the PDF. */
const DRAWN_NAME = 'signature.png';

/** A signature is positioned and sized; it is not faded or turned. */
const SIGN_CONTROLS: readonly OverlayControl[] = Object.freeze<OverlayControl[]>([
  'anchor',
  'offset',
  'scale',
]);

/** Bottom right, in from the corner, at a quarter of the largest size that fits. */
const DEFAULT_PLACEMENT: OverlayPlacement = Object.freeze({
  anchor: 'bottom-right',
  offsetXPt: -48,
  offsetYPt: 72,
  opacity: 1,
  rotationDegrees: 0,
  scale: 0.3,
});

const DEFAULT_FONT_SIZE_PT = 28;
const FONT_SIZE_MIN = 4;
const FONT_SIZE_MAX = 72;

/** The face the browser measures a typed signature in: the one a reader draws Times-Italic with. */
const MEASURE_FONT = '"Times New Roman", Times, serif';

function createSignWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/sign-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

/** How wide a typed signature is at a size, as the browser measures a Times italic. */
function typedWidthPt(text: string, fontSizePt: number): number {
  const context = document.createElement('canvas').getContext('2d');
  if (context === null) return 0;
  context.font = `italic ${fontSizePt}px ${MEASURE_FONT}`;
  return context.measureText(text).width;
}

/** A picture's pixel size, or `undefined` if the browser cannot decode it. */
async function pictureSize(
  file: AcceptedFile,
): Promise<{ readonly width: number; readonly height: number } | undefined> {
  try {
    const bitmap = await createImageBitmap(new Blob([await file.file.arrayBuffer()]));
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    // The tool will refuse it as damaged, with a kind; the preview just shows no marker.
    return undefined;
  }
}

export function SignPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: SignPdfToolProps): JSX.Element {
  const t = useText();
  const [document_, setDocument] = useState<AcceptedFile | undefined>(undefined);
  const [uploaded, setUploaded] = useState<AcceptedFile | undefined>(undefined);
  const [drawn, setDrawn] = useState<AcceptedFile | undefined>(undefined);
  const [pictureSizePx, setPictureSizePx] = useState<
    { readonly width: number; readonly height: number } | undefined
  >(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);

  const [method, setMethod] = useState<Method>('draw');
  const [text, setText] = useState('');
  const [fontSizePt, setFontSizePt] = useState(DEFAULT_FONT_SIZE_PT);
  const [placement, setPlacement] = useState<OverlayPlacement>(DEFAULT_PLACEMENT);
  const [pageIndex, setPageIndex] = useState<number | undefined>(undefined);
  const [fieldName, setFieldName] = useState<string | undefined>(undefined);
  const [inventory, setInventory] = useState<FormInventory | undefined>(undefined);

  const pages = usePageThumbnails({
    file: document_?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<SignPdfOptions>({ tool: toolId, analytics: siteAnalytics, createWorker: createSignWorker, deadlines });

  const picture = method === 'draw' ? drawn : method === 'upload' ? uploaded : undefined;
  const pageCount = pages.pageCount ?? 0;
  const chosenPage = pageIndex ?? Math.max(0, pageCount - 1);
  const preview = pages.thumbnails.get(chosenPage);

  const signatureBoxes = useMemo(
    () =>
      (inventory?.fields ?? []).filter(
        (field): field is FormField & { readonly kind: 'signature' } =>
          field.kind === 'signature' && field.widgets.length > 0,
      ),
    [inventory],
  );

  // An XFA form is refused by the tool; saying so at the drop is kinder than at the button.
  const unsupported: ToolError | undefined =
    inventory?.technology === 'xfa'
      ? createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' })
      : undefined;

  const hasSignature = method === 'type' ? text.trim().length > 0 : picture !== undefined;
  const canStart =
    run.phase === 'choosing' &&
    document_ !== undefined &&
    hasSignature &&
    unsupported === undefined &&
    (fieldName !== undefined || pageCount > 0);

  // The signature boxes, read when the document changes. A failed read offers no boxes and says
  // nothing: the thumbnails report a damaged or encrypted document already, and the tool refuses
  // it with a kind at the run.
  useEffect(() => {
    setInventory(undefined);
    setFieldName(undefined);
    setPageIndex(undefined);
    if (document_ === undefined) return undefined;

    const controller = new AbortController();
    void document_.file
      .arrayBuffer()
      .then((buffer: ArrayBuffer) =>
        readDocumentFormInWorker(new Uint8Array(buffer), controller.signal),
      )
      .then(
        (found: FormInventory) => {
          if (!controller.signal.aborted) setInventory(found);
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [document_]);

  // The picture's size, for the preview's marker.
  useEffect(() => {
    setPictureSizePx(undefined);
    if (picture === undefined) return undefined;
    let current = true;
    void pictureSize(picture).then((size) => {
      if (current) setPictureSizePx(size);
    });
    return () => {
      current = false;
    };
  }, [picture]);

  const extent = useMemo(() => {
    if (preview === undefined) return { widthFraction: 0, heightFraction: 0 };
    const page = { widthPt: preview.widthPt, heightPt: preview.heightPt };
    if (method === 'type') return textExtentOn(typedWidthPt(text, fontSizePt), fontSizePt, page);
    return pictureSizePx === undefined
      ? { widthFraction: 0, heightFraction: 0 }
      : imageExtentOn(pictureSizePx, page);
  }, [preview, method, text, fontSizePt, pictureSizePx]);

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const pdf = outcome.accepted.find((file) => file.format === 'pdf');
      const image = outcome.accepted.find((file) => IMAGE_FORMATS.includes(file.format));
      if (pdf !== undefined) setDocument(pdf);
      if (image !== undefined) {
        setUploaded(image);
        setMethod('upload');
      }
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  // The pad's drawing, through intake like any other picture: sniffed, and held to the limits.
  const onDrawn = useCallback(
    (signature: Blob | undefined): void => {
      run.clearOutcome();
      if (signature === undefined) {
        setDrawn(undefined);
        return;
      }
      const file = new File([signature], DRAWN_NAME, { type: 'image/png' });
      void acceptFiles([file], {
        acceptedFormats: DRAWN_FORMATS,
        limits,
        selectedBytes: 0,
        selectedCount: 0,
        maximumDocuments: 1,
      }).then((outcome) => {
        setDrawn(outcome.accepted[0]);
        setRejections(outcome.rejected);
      });
    },
    [limits, run],
  );

  const startOver = (): void => {
    setDocument(undefined);
    setUploaded(undefined);
    setDrawn(undefined);
    setRejections([]);
    setPlacement(DEFAULT_PLACEMENT);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || document_ === undefined) return;
    setRejections([]);
    const target: SignPdfOptions['target'] =
      fieldName === undefined
        ? { kind: 'page', pageIndex: chosenPage, placement }
        : { kind: 'field', fieldName };

    if (method === 'type') {
      run.start([document_], { content: { kind: 'text', text, fontSizePt }, target });
    } else if (picture !== undefined) {
      run.start([document_, picture], { content: { kind: 'image' }, target });
    }
  };

  const numberFrom = (event: Event, fallback: number): number => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return fallback;
    return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fallback;
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, run.output.length)}
        summaryParams={{ count: run.output.length }}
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

      {document_ === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <p class="mp-chosen__name">{document_.name}</p>
        </section>
      )}

      {pages.failure === undefined ? null : <ErrorNotice error={pages.failure} />}
      {unsupported === undefined ? null : <ErrorNotice error={unsupported} />}
      {pages.drawing ? <p class="mp-pages__drawing">{t('pages.drawing')}</p> : null}
      {document_ !== undefined && inventory === undefined && pages.failure === undefined ? (
        <p class="mp-overlay__note">{t('tool.sign-pdf.ui.reading')}</p>
      ) : null}

      <fieldset class="mp-overlay__fields" disabled={run.running}>
        <legend class="mp-overlay__legend">{t('tool.sign-pdf.ui.method.heading')}</legend>
        {(['draw', 'type', 'upload'] as const).map((choice) => (
          <label key={choice} class="mp-overlay__option">
            <input
              type="radio"
              name="signature-method"
              checked={method === choice}
              onChange={() => {
                setMethod(choice);
                run.clearOutcome();
              }}
            />
            <span class="mp-overlay__label">{t(`tool.sign-pdf.ui.method.${choice}`)}</span>
          </label>
        ))}
      </fieldset>

      {method === 'draw' ? <SignaturePad onChange={onDrawn} disabled={run.running} /> : null}

      {method === 'type' ? (
        <div class="mp-signature__typed">
          <label class="mp-overlay__field">
            <span class="mp-overlay__label">{t('tool.sign-pdf.ui.type.label')}</span>
            <input
              type="text"
              class="mp-signature__name"
              value={text}
              autocomplete="name"
              disabled={run.running}
              onInput={(event) => {
                const input = event.currentTarget;
                if (input instanceof HTMLInputElement) setText(input.value);
                run.clearOutcome();
              }}
            />
          </label>
          <label class="mp-overlay__field">
            <span class="mp-overlay__label">{t('tool.sign-pdf.ui.font-size')}</span>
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
        </div>
      ) : null}

      {method === 'upload' ? (
        <p class="mp-overlay__note">
          {uploaded === undefined
            ? t('tool.sign-pdf.ui.upload.prompt')
            : t('tool.sign-pdf.ui.upload.chosen')}
        </p>
      ) : null}

      {signatureBoxes.length === 0 ? null : (
        <fieldset class="mp-overlay__fields" disabled={run.running}>
          <legend class="mp-overlay__legend">{t('tool.sign-pdf.ui.target.heading')}</legend>
          <label class="mp-overlay__option">
            <input
              type="radio"
              name="signature-target"
              checked={fieldName === undefined}
              onChange={() => setFieldName(undefined)}
            />
            <span class="mp-overlay__label">{t('tool.sign-pdf.ui.target.page')}</span>
          </label>
          {signatureBoxes.map((field) => (
            <label key={field.name} class="mp-overlay__option">
              <input
                type="radio"
                name="signature-target"
                checked={fieldName === field.name}
                onChange={() => setFieldName(field.name)}
              />
              <span class="mp-overlay__label">
                {t('tool.sign-pdf.ui.target.field', {
                  page: (field.widgets[0]?.pageIndex ?? 0) + 1,
                })}
              </span>
              <span class="mp-form__markers">{field.label}</span>
            </label>
          ))}
        </fieldset>
      )}

      {fieldName === undefined ? (
        <>
          {pageCount > 1 ? (
            <label class="mp-overlay__field">
              <span class="mp-overlay__label">{t('tool.sign-pdf.ui.page.label')}</span>
              <select
                class="mp-form__select"
                value={String(chosenPage)}
                disabled={run.running}
                onChange={(event) => {
                  const select = event.currentTarget;
                  if (select instanceof HTMLSelectElement) setPageIndex(Number(select.value));
                }}
              >
                {Array.from({ length: pageCount }, (_, index) => (
                  <option key={index} value={String(index)}>
                    {t('tool.sign-pdf.ui.page.option', { page: index + 1 })}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <OverlayPositioner
            headingId="tool.sign-pdf.ui.position.heading"
            placement={placement}
            onPlacementChange={setPlacement}
            page={preview}
            extent={extent}
            markerShape="content"
            sampleText={method === 'type' ? text : undefined}
            controls={SIGN_CONTROLS}
            disabled={run.running}
          />
        </>
      ) : (
        <p class="mp-overlay__note">{t('tool.sign-pdf.ui.field.note')}</p>
      )}

      <p class="mp-overlay__warning">{t('tool.sign-pdf.ui.not-digital')}</p>

      {document_ !== undefined && !hasSignature ? (
        <p class="mp-overlay__note">{t('tool.sign-pdf.ui.needed')}</p>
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
