/**
 * The interface half of the kernel — intake, the run lifecycle, progress, result delivery,
 * error presentation (MNT-01).
 *
 * What a tool run *is* on the main thread — reading the files, re-checking the abort,
 * driving the bridge, resolving to one of three outcomes and reporting the run — is here,
 * in `run/`. What a `Worker` is stays in `apps/web`, which is the only package that knows
 * what a bundle is: `useToolRun` takes a factory, exactly as `runToolInWorker` does, and
 * names no DOM worker type.
 */

export { CatalogueContext, useCatalogue, useText, type TextRenderer } from './catalogue.js';

// Analytics (FR-700 to FR-725): the collector every island's sink feeds, and the pieces a
// page assembles it from. Nothing here touches `navigator`, `document` or `fetch`; the page
// hands those in, so the consent gate and FR-721 are tested with maps and arrays.
export { createCollector, type AnalyticsTransport, type Collector, type CollectorSettings } from './analytics/collector.js';
export {
  CONSENT_STORAGE_KEY,
  consentAllows,
  consentRequired,
  readConsent,
  writeConsent,
  type ConsentChoice,
  type ConsentState,
  type ConsentStorage,
} from './analytics/consent.js';
export { browserFamilyOf, channelOf, connectionClassOf, deviceClassOf } from './analytics/classify.js';
export { landingRoute, type SessionStorageLike } from './analytics/session.js';
export { createSiteAnalytics, type SiteAnalytics, type SiteAnalyticsDependencies } from './analytics/site.js';
export { observeWebVitals, type VitalsEnvironment } from './analytics/vitals.js';

export { FileIntake, type FileIntakeProps } from './intake/FileIntake.js';
export { UploadIntake, type UploadIntakeProps } from './intake/UploadIntake.js';
export {
  acceptFiles,
  acceptForUpload,
  type AcceptedFile,
  type IntakeOptions,
  type IntakeOutcome,
  type ReadableFile,
  type Rejection,
  type UploadFile,
  type UploadOutcome,
} from './intake/accept.js';

// The server tier (FR-200, FR-222): upload, wait, collect. `fetch` is a parameter of the
// lifecycle for the reason a worker factory is a parameter of `useToolRun`.
export {
  runServerJob,
  type JobFetch,
  type JobOutcome,
  type JobResponse,
  type JobStage,
  type ServerJobRequest,
} from './server/job.js';
export {
  outputNameFor,
  useServerJob,
  type ServerJob,
  type ServerJobPhase,
  type ServerJobSettings,
  type UseServerJobOptions,
} from './server/useServerJob.js';
export { JobProgress, jobStageText, type JobProgressProps } from './server/JobProgress.js';
export { readDocuments } from './intake/read.js';
export { SNIFF_BYTES, sniffFormat } from './intake/sniff.js';
export {
  checkFileSize,
  checkFormat,
  checkTotalSize,
  type IntakeLimits,
} from './intake/validate.js';

export { SelectionList, type SelectedFile, type SelectionListProps } from './selection/SelectionList.js';
export { moveItem, removeItem } from './selection/reorder.js';

// The page grid (FR-103 to FR-106), in three pieces: the set arithmetic a pointing device
// produces, the render lifecycle, and the shell that draws it. The engine is not among them
// — a renderer arrives as a function, for the reason `useToolRun` takes a worker factory.
export { PageSelector, type PageSelectorProps } from './pages/PageSelector.js';
// The ordering grid, for the one tool in Batch A that asks for a sequence rather than a set
// (FR-105). A sibling of the selector rather than a mode on it; they share the cell.
export { PageArranger, type PageArrangerProps } from './pages/PageArranger.js';
export { PageThumb, type PageThumbProps } from './pages/PageThumb.js';
export {
  NO_PAGES,
  clearPages,
  extendSelection,
  invertPages,
  isPageSelected,
  selectEveryPage,
  togglePage,
  type PageSelection,
} from './pages/selection.js';
export {
  thumbnailFailureOf,
  usePageThumbnails,
  type PageThumbnail,
  type RenderThumbnails,
  type ThumbnailRequest,
  type ThumbnailState,
  type UsePageThumbnailsOptions,
} from './pages/thumbnails.js';

// The overlay positioner (FR-107 to FR-110), in the same three pieces the page grid is in:
// the geometry is `packages/core`, shared with the tools so the preview cannot disagree with
// the output; the unit conversion is `preview.ts`; the shell draws it. No engine among them —
// the page picture arrives as a thumbnail the grid has already drawn.
export {
  OverlayPositioner,
  type OverlayControl,
  type OverlayMarkerShape,
  type OverlayPositionerProps,
} from './overlay/OverlayPositioner.js';
export { previewBoxOf, type OverlayExtent, type PreviewBox, type PreviewPage } from './overlay/preview.js';

// The signature pad (FR-118): a canvas that hands back a PNG of what was drawn, cropped to its
// ink. Shared because nothing in it names the operation; the arithmetic is `signature/pad.ts`,
// tested, and the component is markup and four handlers.
export { SignaturePad, type SignaturePadProps } from './signature/SignaturePad.js';

// FR-122. Boxes dragged across a page preview, reported as fractions of the page as shown —
// the frame the tool renders in. Shared because nothing in it names the operation; the
// arithmetic is `regions/geometry.ts`, where it is tested.
export {
  RegionDrawer,
  type RegionDrawerPage,
  type RegionDrawerProps,
} from './regions/RegionDrawer.js';

export { runTool, type ToolRunRequest } from './run/run.js';
export { useToolRun, type ToolRun, type ToolRunPhase, type UseToolRunOptions } from './run/useToolRun.js';

export {
  ProgressReport,
  type ProgressReportProps,
  type ProgressStrings,
} from './progress/ProgressReport.js';

export { ResultDelivery, type ResultDeliveryProps, type ResultStrings } from './result/ResultDelivery.js';
export { blobOf, saveBlob, zipOf } from './result/deliver.js';

// The per-tool words those three components take as props (D-16). One derivation, so a new
// tool gets the correspondence rather than assembling it.
export {
  toolActionId,
  toolProgressStrings,
  toolResultStrings,
  toolSelectionHeadingId,
} from './tool-strings.js';

export { ErrorNotice, type ErrorNoticeProps } from './error/ErrorNotice.js';
export { RejectionList, type RejectionListProps } from './rejection/RejectionList.js';
