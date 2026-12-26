/**
 * Shared interface components — intake, progress, result delivery, error presentation.
 *
 * Presentational only. What a tool run *is* — the worker, its URL, the deadlines it waits
 * on — belongs to `apps/web`, which is the only package that knows what a bundle is. These
 * take props and render; they start nothing.
 */

export { CatalogueContext, useText, type TextRenderer } from './catalogue.js';

export { FileIntake, type FileIntakeProps } from './intake/FileIntake.js';
export {
  acceptFiles,
  type AcceptedFile,
  type IntakeOptions,
  type IntakeOutcome,
  type ReadableFile,
  type Rejection,
} from './intake/accept.js';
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

export { ProgressReport, type ProgressReportProps } from './progress/ProgressReport.js';

export { ResultDelivery, type ResultDeliveryProps } from './result/ResultDelivery.js';
export { blobOf, saveBlob, zipOf } from './result/deliver.js';

export { ErrorNotice, type ErrorNoticeProps } from './error/ErrorNotice.js';
