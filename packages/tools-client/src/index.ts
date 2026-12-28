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
