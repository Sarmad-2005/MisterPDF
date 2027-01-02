/**
 * Scan to PDF, as the user drives it — FR-126, HW-01, UI-02, UI-03, UI-04, UI-10, UI-11, FR-501.
 *
 * Two ways in and one list. The camera (UI-03) and file upload (UI-02) both add pictures to the
 * same list of pages, which the user can reorder, remove from, and retake into before anything is
 * built. The tool never learns which way a page arrived.
 *
 * ## Upload is always there
 *
 * HW-01 requires the route to degrade to upload where the camera is unavailable or refused. The
 * way this route meets that is by never depending on the camera: the upload control is on screen
 * from the start, and the camera button is offered beside it only where the browser has the API.
 * A refusal therefore costs the user a sentence explaining it (`scan/camera.ts` says which
 * sentence, and why there are two) and nothing else. Permission is asked on the button press, not
 * on page load.
 *
 * ## Retake
 *
 * "Retake" on a page reopens the camera aimed at that page: the next picture replaces it in place
 * rather than being added at the end, which is what makes retaking page 3 of 10 one action instead
 * of three.
 *
 * ## What the pictures are
 *
 * A capture is the video frame drawn to a canvas and encoded as a JPEG, wrapped as a `File` so it
 * is an `AcceptedFile` like an upload and travels to the worker the same way — transferred, not
 * copied (PR-12). Thumbnails are object URLs of the pictures themselves, revoked when a page is
 * removed, replaced or the route is reset, so a long session does not accumulate them.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  asFileName,
  mediaTypeFor,
  type FormatId,
  type MaximumDocuments,
  type RegisteredToolId,
  type StringId,
  type ToolRunDeadlines,
  type WorkerHostPort,
} from '@misterpdf/core';
import type { ScanToPdfOptions } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  moveItem,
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
} from '@misterpdf/ui';

import {
  cameraOffered,
  fallbackNoticeFor,
  openCamera,
  stopCamera,
} from './scan/camera';
import { siteAnalytics } from '../analytics/site.js';

export interface ScanToPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

function createScanToPdfWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/scan-to-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

/** One page in the list: the picture, and its thumbnail's object URL. */
interface ScanPage {
  readonly key: number;
  readonly file: AcceptedFile;
  readonly previewUrl: string;
}

/** The page sizes offered, with their labels. */
const PAGE_SIZES: readonly { readonly value: ScanToPdfOptions['pageSize']; readonly label: StringId }[] =
  Object.freeze([
    { value: 'a4', label: 'tool.scan-to-pdf.ui.size.a4' },
    { value: 'letter', label: 'tool.scan-to-pdf.ui.size.letter' },
    { value: 'fit', label: 'tool.scan-to-pdf.ui.size.fit' },
  ]);

/** JPEG quality for a capture. High: the tool re-encodes after straightening. */
const CAPTURE_QUALITY = 0.92; // config-exempt: encoder quality for an intermediate picture

/** The camera's state on this page. */
type CameraState =
  | { readonly kind: 'closed' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'open'; readonly stream: MediaStream };

/** The current video frame as a JPEG, or `undefined` if the camera has not produced one yet. */
async function captureFrame(video: HTMLVideoElement): Promise<Blob | undefined> {
  if (video.videoWidth === 0 || video.videoHeight === 0) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (context === null) return undefined;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, mediaTypeFor('jpg'), CAPTURE_QUALITY);
  });
  canvas.width = 1;
  canvas.height = 1;
  return blob ?? undefined;
}

export function ScanToPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: ScanToPdfToolProps): JSX.Element {
  const t = useText();
  const [pages, setPages] = useState<readonly ScanPage[]>([]);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [straighten, setStraighten] = useState(true);
  const [pageSize, setPageSize] = useState<ScanToPdfOptions['pageSize']>('a4');
  const [camera, setCamera] = useState<CameraState>({ kind: 'closed' });
  const [cameraNotice, setCameraNotice] = useState<StringId | undefined>(undefined);
  /** The page a capture replaces, or `undefined` to add a new one. */
  const [retaking, setRetaking] = useState<number | undefined>(undefined);
  // Decided after hydration: the pre-rendered page has no `navigator`, and the camera button
  // appearing a moment late is better than a button that does nothing.
  const [offerCamera, setOfferCamera] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const nextKey = useRef(1);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  const run = useToolRun<ScanToPdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createScanToPdfWorker,
    deadlines,
  });

  useEffect(() => {
    setOfferCamera(cameraOffered(navigator));
  }, []);

  // The stream is attached once the video element exists, and released when the camera closes or
  // the route goes away.
  useEffect(() => {
    if (camera.kind !== 'open') return undefined;
    const element = video.current;
    if (element !== null) {
      element.srcObject = camera.stream;
      void element.play().catch(() => undefined);
    }
    return () => {
      stopCamera(camera.stream);
    };
  }, [camera]);

  // Object URLs outlive nothing: revoked on unmount for whatever is still listed.
  useEffect(
    () => () => {
      for (const page of pagesRef.current) URL.revokeObjectURL(page.previewUrl);
    },
    [],
  );

  const pageOf = (file: AcceptedFile, blob: Blob): ScanPage => {
    const key = nextKey.current;
    nextKey.current += 1;
    return { key, file, previewUrl: URL.createObjectURL(blob) };
  };

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const added = outcome.accepted.map((file) =>
        pageOf(file, file.file instanceof Blob ? file.file : new Blob([])),
      );
      setPages((current) => [...current, ...added]);
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  const startCamera = async (replacing?: number): Promise<void> => {
    setRetaking(replacing);
    setCameraNotice(undefined);
    if (camera.kind === 'open') return;
    setCamera({ kind: 'starting' });
    const outcome = await openCamera(navigator);
    if (outcome.kind === 'ready') {
      setCamera({ kind: 'open', stream: outcome.stream });
    } else {
      setCamera({ kind: 'closed' });
      setRetaking(undefined);
      setCameraNotice(fallbackNoticeFor(outcome));
    }
  };

  const closeCamera = (): void => {
    setCamera({ kind: 'closed' });
    setRetaking(undefined);
  };

  const capture = async (): Promise<void> => {
    const element = video.current;
    if (element === null) return;
    const blob = await captureFrame(element);
    if (blob === undefined) return;
    const number = (retaking ?? pages.length) + 1;
    const name = `scan-${String(number).padStart(2, '0')}.jpg`;
    const file = new File([blob], name, { type: blob.type });
    const accepted: AcceptedFile = { file, name: asFileName(name), format: 'jpg', sizeBytes: blob.size };
    const page = pageOf(accepted, blob);
    if (retaking === undefined) {
      setPages((current) => [...current, page]);
    } else {
      const at = retaking;
      setPages((current) =>
        current.map((existing, index) => {
          if (index !== at) return existing;
          URL.revokeObjectURL(existing.previewUrl);
          return page;
        }),
      );
      // One retake replaces one page; the camera stays open for adding more.
      setRetaking(undefined);
    }
    run.clearOutcome();
  };

  const move = (from: number, to: number): void => {
    setPages((current) => moveItem(current, from, to));
    run.clearOutcome();
  };

  const remove = (index: number): void => {
    setPages((current) =>
      current.filter((page, at) => {
        if (at === index) URL.revokeObjectURL(page.previewUrl);
        return at !== index;
      }),
    );
    if (retaking === index) setRetaking(undefined);
    run.clearOutcome();
  };

  const startOver = (): void => {
    for (const page of pages) URL.revokeObjectURL(page.previewUrl);
    setPages([]);
    setRejections([]);
    run.reset();
  };

  const canStart = run.phase === 'choosing' && pages.length > 0;
  const start = (): void => {
    if (!canStart) return;
    closeCamera();
    setRejections([]);
    run.start(
      pages.map((page) => page.file),
      { straighten, pageSize },
    );
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, pages.length)}
        summaryParams={{ count: pages.length }}
        onStartOver={startOver}
      />
    );
  }

  const selectedBytes = pages.reduce((sum, page) => sum + page.file.sizeBytes, 0);

  return (
    <div class="mp-tool">
      {offerCamera ? (
        <section class="mp-scan__camera">
          {camera.kind === 'closed' ? (
            <button
              type="button"
              class="mp-button mp-button--primary"
              disabled={run.running}
              onClick={() => void startCamera()}
            >
              {t('tool.scan-to-pdf.ui.camera.start')}
            </button>
          ) : null}
          {camera.kind === 'starting' ? <p class="mp-overlay__note">{t('tool.scan-to-pdf.ui.camera.starting')}</p> : null}
          {camera.kind === 'open' ? (
            <div class="mp-scan__viewfinder">
              <video
                ref={video}
                class="mp-scan__video"
                aria-label={t('tool.scan-to-pdf.ui.camera.preview')}
                autoplay
                muted
                playsInline
              />
              <p class="mp-overlay__note">{t('tool.scan-to-pdf.ui.camera.hint')}</p>
              <div class="mp-scan__controls">
                <button type="button" class="mp-button mp-button--primary" onClick={() => void capture()}>
                  {retaking === undefined
                    ? t('tool.scan-to-pdf.ui.camera.capture')
                    : t('tool.scan-to-pdf.ui.camera.replace', { page: retaking + 1 })}
                </button>
                <button type="button" class="mp-button" onClick={closeCamera}>
                  {t('tool.scan-to-pdf.ui.camera.done')}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {cameraNotice === undefined ? null : (
        <p class="mp-overlay__warning" role="status">
          {t(cameraNotice)}
        </p>
      )}

      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={selectedBytes}
        maximumDocuments={maximumDocuments}
        selectedCount={pages.length}
        onIntake={onIntake}
        disabled={run.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {pages.length === 0 ? (
        <p class="mp-overlay__note">{t('tool.scan-to-pdf.ui.needed')}</p>
      ) : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <ol class="mp-scan__pages" aria-label={t('tool.scan-to-pdf.ui.pages.heading')}>
            {pages.map((page, index) => (
              <li key={page.key} class="mp-scan__page">
                <img
                  class="mp-scan__thumb"
                  src={page.previewUrl}
                  alt={t('tool.scan-to-pdf.ui.pages.item', { page: index + 1 })}
                />
                <span class="mp-scan__label">{t('tool.scan-to-pdf.ui.pages.item', { page: index + 1 })}</span>
                <div class="mp-scan__actions">
                  <button
                    type="button"
                    class="mp-button mp-button--quiet"
                    disabled={run.running || index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    {t('selection.move-up')}
                  </button>
                  <button
                    type="button"
                    class="mp-button mp-button--quiet"
                    disabled={run.running || index === pages.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    {t('selection.move-down')}
                  </button>
                  {offerCamera ? (
                    <button
                      type="button"
                      class="mp-button mp-button--quiet"
                      disabled={run.running}
                      onClick={() => void startCamera(index)}
                    >
                      {t('tool.scan-to-pdf.ui.pages.retake')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    class="mp-button mp-button--quiet"
                    disabled={run.running}
                    onClick={() => remove(index)}
                  >
                    {t('selection.remove')}
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section class="mp-overlay__fields">
        <label class="mp-overlay__field mp-overlay__field--choice">
          <input
            type="checkbox"
            checked={straighten}
            disabled={run.running}
            onChange={(event) => {
              setStraighten(event.currentTarget.checked);
              run.clearOutcome();
            }}
          />
          <span class="mp-overlay__label">{t('tool.scan-to-pdf.ui.straighten')}</span>
        </label>
        <p class="mp-overlay__note">{t('tool.scan-to-pdf.ui.straighten.hint')}</p>

        <h3 class="mp-overlay__legend">{t('tool.scan-to-pdf.ui.size.heading')}</h3>
        {PAGE_SIZES.map((choice) => (
          <label key={choice.value} class="mp-overlay__field mp-overlay__field--choice">
            <input
              type="radio"
              name="scan-page-size"
              value={choice.value}
              checked={pageSize === choice.value}
              disabled={run.running}
              onChange={() => {
                setPageSize(choice.value);
                run.clearOutcome();
              }}
            />
            <span class="mp-overlay__label">{t(choice.label)}</span>
          </label>
        ))}
      </section>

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
