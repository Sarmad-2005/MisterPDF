/**
 * Client tool modules — FR-100, INV-1.
 *
 * One export per tool, and nothing else. No registry, no dispatcher, no base class: which
 * tools exist is `packages/core`'s registry, and how one is reached is `apps/web`'s worker
 * entry point. A tool is `(buffers, options) => buffers`.
 */

export { mergePdf } from './merge-pdf/merge-pdf.js';
export type { MergePdfOptions } from './merge-pdf/merge-pdf.js';

export { splitPdf } from './split-pdf/split-pdf.js';
export type { PageRange, SplitDelivery, SplitPdfOptions } from './split-pdf/options.js';

// Batch A: the four tools that share a page-selection interface (FR-103 to FR-106). They
// share `openSingleDocument`, the selection checks and the archive packer, and differ in one
// line each — which list of page indices they hand to `copyPages`, or whether they copy at all.
export { removePages } from './remove-pages/remove-pages.js';
export type { RemovePagesOptions } from './remove-pages/remove-pages.js';

export { extractPages } from './extract-pages/extract-pages.js';
export type { ExtractDelivery, ExtractPagesOptions } from './extract-pages/extract-pages.js';

export { organizePages } from './organize-pages/organize-pages.js';
export type { OrganizePagesOptions } from './organize-pages/organize-pages.js';

export { rotatePages } from './rotate-pages/rotate-pages.js';
export type { QuarterTurns, RotatePagesOptions } from './rotate-pages/rotate-pages.js';

// Batch B: the four tools that place something onto a page (FR-107 to FR-110). They share
// `openSingleDocument` with Batch A and the placement geometry in `packages/core` with the
// interface, so the preview and the output cannot disagree about where a mark lands.
export { cropPdf } from './crop-pdf/crop-pdf.js';
export type { CropPdfOptions } from './crop-pdf/crop-pdf.js';

export { addPageNumbers } from './add-page-numbers/add-page-numbers.js';
export type { AddPageNumbersOptions } from './add-page-numbers/add-page-numbers.js';

export { addWatermark } from './add-watermark/add-watermark.js';
export type {
  AddWatermarkOptions,
  WatermarkContent,
  WatermarkTiling,
} from './add-watermark/add-watermark.js';

export { addHeaderFooter, BAND_BOUNDS } from './add-header-footer/add-header-footer.js';
export type {
  AddHeaderFooterOptions,
  HeaderFooterBand,
} from './add-header-footer/add-header-footer.js';
