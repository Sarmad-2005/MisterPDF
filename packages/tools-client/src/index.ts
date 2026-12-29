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

// Batch C: the four tools that convert between PDF pages and images (FR-111 to FR-114).
// `raster/` is the shared half of PDF to JPG and PDF to PNG — the resolution arithmetic, the
// HW-02 budget and the one-page-at-a-time loop. `classifyRenderFailure` is exported for
// `apps/web`, whose page-thumbnail renderer needs the same pdf.js mapping and cannot be
// imported from here (INV-1).
export { classifyRenderFailure } from './raster/errors.js';
export {
  checkDpi,
  checkRasterBudget,
  checkRasterProduced,
  DEFAULT_DPI,
  DPI_BOUNDS,
  DPI_CHOICES,
  HIGHEST_DPI,
  MAX_CANVAS_PIXELS,
  pixelSizeFor,
  pixelsIn,
  projectedOutputBytes,
  scaleForDpi,
  type OfferedDpi,
  type PageSizePt,
  type PageSizePx,
  type RasterBudget,
  type RasterFormat,
} from './raster/dpi.js';

export { pdfToJpg } from './pdf-to-jpg/pdf-to-jpg.js';
export type { PdfToJpgOptions } from './pdf-to-jpg/pdf-to-jpg.js';
// The shared options shape, for an island that assembles them and for FR-113.
export type { RasterToolOptions } from './raster/tool.js';

export { jpgToPdf, IMAGE_FORMATS } from './jpg-to-pdf/jpg-to-pdf.js';
export type { JpgToPdfOptions } from './jpg-to-pdf/jpg-to-pdf.js';
export {
  checkMargin,
  MARGIN_BOUNDS,
  ORIENTATIONS,
  PAGE_SIZES,
  pageSizeFor,
  placementFor,
  type ImageSizePx,
  type Orientation,
  type PageSizeName,
  type Placement,
} from './jpg-to-pdf/pages.js';

// Batch D: the four tools that transform the document as a whole (FR-116, FR-117, FR-120,
// FR-121). The first two are the only tools in the product not built on pdf-lib — AES-256 is
// beyond it — and reach the PDF structure capability in `engines/structure/`, whose one dynamic
// import is what keeps 355KB of WebAssembly out of every other route's chunk (FR-501).
//
// The engine loader is deliberately not exported. `runProtectPdf` and its siblings take one so
// that the suites can drive the real engine under Node, and a caller able to supply its own
// loader could supply one that uploads — the same reason `runPdfToJpg` stays inside its module.
export { protectPdf, passwordIsUsable, ALL_PERMITTED } from './protect-pdf/protect-pdf.js';
export type { DocumentPermissions, ProtectPdfOptions } from './protect-pdf/protect-pdf.js';

// The pattern the structure engine's binary carries in a build, for the one test that reads
// `dist` (FR-501). Data, not a way to reach the engine.
export { STRUCTURE_ENGINE_BINARY } from './engines/structure/asset.js';

// FR-117, LEG-04. The tool removes protection from a document whose password the caller
// supplies, and does nothing that would work without it: one password, one invocation, no
// recovery, no guessing, no list. `unlock-pdf.ts` sets out why that is the shape of the code
// rather than a line in a policy, and the suite counts the invocations.
export { unlockPdf } from './unlock-pdf/unlock-pdf.js';
export type { UnlockPdfOptions } from './unlock-pdf/unlock-pdf.js';

// FR-120. Form fields and annotations become page content. pdf-lib, not the structure engine:
// this is page-tree
// and content-stream work, and `apps/web/src/bundle.test.ts` derives which routes reach the
// engine from the source, so a tool that does not import `../engines/structure/` is asserted not
// to ship it.
//
// `FlattenTarget` is exported because the island renders one control per member and a
// programmatic caller (FR-601) needs to name one; the geometry in `appearance.ts` and the
// annotation walk in `annotations.ts` are not, because they are how this tool works rather than
// what it offers.
export { flattenPdf } from './flatten-pdf/flatten-pdf.js';
export type { FlattenPdfOptions, FlattenTarget } from './flatten-pdf/flatten-pdf.js';

// FR-121. The four fields a document reports about itself, written or removed. pdf-lib, and the
// one tool that loads with pdf-lib's own metadata stamping turned off — a strip-all that returns
// a document reporting `Producer: pdf-lib` has not stripped the metadata.
//
// `readDocumentMetadata` is exported because FR-121 asks for a read and the tool contract has no
// shape for one: a tool returns documents. It is a function over bytes, called by a worker in
// `apps/web` when a file is chosen, and `edit-metadata.ts` argues the division rather than
// assuming it. The `/Info` helpers below it are exported for the same caller, which needs to know
// what the document said in order to show it.
export { editMetadata } from './edit-metadata/edit-metadata.js';
export type { EditMetadataOptions } from './edit-metadata/edit-metadata.js';
export { readDocumentMetadata } from './edit-metadata/read.js';
export { METADATA_FIELDS, NO_METADATA } from './edit-metadata/metadata.js';
export type { DocumentMetadata, MetadataField } from './edit-metadata/metadata.js';

// FR-119 and FR-118's shared piece: what a document's AcroForm contains — each field's kind,
// constraints, current value and widget positions — as plain data an island can render from.
// Two reads over one inventory, served in workers through `apps/web`'s read bridge:
// `readFillableForm` refuses what Fill forms refuses, by the same `checkFillable`;
// `readDocumentForm` refuses nothing a valid document can hold, because Sign can still sign a
// document FR-119 cannot fill. `fields.ts` argues why the technology is reported rather than a
// boolean.
export { checkFillable, readDocumentForm, readFillableForm } from './acroform/read.js';
export {
  FILLABLE_FIELD_KINDS,
  FORM_FIELD_KINDS,
  isFillableKind,
} from './acroform/fields.js';
export type {
  FieldWidget,
  FillableFieldKind,
  FormField,
  FormFieldKind,
  FormInventory,
  FormTechnology,
} from './acroform/fields.js';

// FR-119. Values written into a document's AcroForm fields, checked against the same inventory
// `readFillableForm` gives the island, before anything is written. `FieldValue` is exported
// because it is the shape of the options; the checks in `values.ts` are exported because the
// island marks unmet required fields by asking the same question the tool refuses on.
export { fillPdfForm } from './fill-pdf-form/fill-pdf-form.js';
export type { FieldValue, FillPdfFormOptions } from './fill-pdf-form/fill-pdf-form.js';
export { resultingValues, unmetRequired } from './fill-pdf-form/values.js';

// FR-118. A drawn, typed or uploaded signature placed on a page, or fitted into a signature field
// the AcroForm reader found. A picture of a signature, not a digital one: the route says so. The
// drawn and uploaded kinds are both images, arriving as a second document as a watermark's does.
export { signPdf } from './sign-pdf/sign-pdf.js';
export type { SignatureContent, SignatureTarget, SignPdfOptions } from './sign-pdf/sign-pdf.js';

// FR-122. Safety-critical. Every page with a marked region is rebuilt as a picture of itself
// with the regions painted black into the bitmap, and its original content, annotations and
// form fields are removed from the file — not covered.
export { redactPdf } from './redact-pdf/redact-pdf.js';
export type { RedactionRegion, RedactPdfOptions } from './redact-pdf/redact-pdf.js';

// FR-115. Image downsampling and JPEG re-encoding through the browser's own codec, plus lossless
// structural savings — the permissively licensed route (CON-03, LIC-03); no Ghostscript, no
// MuPDF. Never returns a larger file. The levels are exported because the island offers them.
export { compressPdf, COMPRESSION_LEVELS, DEFAULT_LEVEL } from './compress-pdf/compress-pdf.js';
export type { CompressionLevel, CompressPdfOptions } from './compress-pdf/compress-pdf.js';

// Batch G's shared piece: the text layer, read with where each run sits and how it is set. PDF to
// text, PDF to Markdown and Compare are built on it, and it is exported rather than kept private
// because the next two consumers are outside this batch — Redact (FR-122) finding a phrase's box
// to mark, and the AI tier extracting text in a worker so the file itself never leaves (FR-301).
// A run's box is in the frame `RedactionRegion.box` already uses, so neither has to convert.
export {
  checkTextLayer,
  extractText,
  hasTextLayer,
  type DocumentText,
  type FontSlant,
  type FontWeight,
  type PageText,
  type TextDirection,
  type TextRequest,
  type TextRun,
} from './text/extract.js';
export { linesOf, paragraphsOf, type TextLine } from './text/lines.js';

// FR-123. The text layer as a plain UTF-8 file, a line for a line. A scan is refused with
// `no-text-layer` rather than answered with an empty file.
export { pdfToText } from './pdf-to-text/pdf-to-text.js';
export type { PdfToTextOptions } from './pdf-to-text/pdf-to-text.js';

// FR-124. The text layer with its structure inferred from how it is set: headings by size or by
// bold, lists by their markers, code by its fixed-pitch face. Reads font weight, which PDF to text
// does not, because a bold heading at body size has no other tell.
export { pdfToMarkdown } from './pdf-to-markdown/pdf-to-markdown.js';
export type { PdfToMarkdownOptions } from './pdf-to-markdown/pdf-to-markdown.js';

// FR-125. Two documents' text, lined up and compared word by word, written as one HTML page that
// is both the side-by-side view and the download. The page's words arrive as options, because a
// tool holds no sentences (UI-11).
export { comparePdf } from './compare-pdf/compare-pdf.js';
export type { ComparePdfOptions } from './compare-pdf/compare-pdf.js';
export type { CompareReportLabels } from './compare-pdf/report.js';

// FR-126, HW-01. Pictures of pages in, one PDF out, each sheet found, cut out and squared up first.
// The camera is the route's business; by the time a capture reaches this tool it is a JPEG like an
// uploaded one, which is what makes the upload fallback the same operation rather than a second one.
export { scanToPdf } from './scan-to-pdf/scan-to-pdf.js';
export type { ScanToPdfOptions } from './scan-to-pdf/scan-to-pdf.js';
