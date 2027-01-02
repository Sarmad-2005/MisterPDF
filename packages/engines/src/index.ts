/**
 * @misterpdf/engines — server engine adapters behind capability interfaces (DC-10, MNT-03).
 *
 * The only package that imports an engine library or starts a program (INV-2). Calling code
 * holds one of the four capability interfaces and names no program: which adapter serves a
 * capability is configuration (`ENGINE_*` in `.env.example`), so replacing an engine whose
 * licence position changed touches the adapter and the configuration, not the caller.
 *
 * Fakes for tests are a separate entry point, `@misterpdf/engines/fakes`.
 */

export type {
  Engine,
  EngineAvailability,
  EngineCall,
  EngineProgress,
  EngineDescription,
  EngineOutcome,
  FailureMode,
  PermittedEngineLicence,
  VersionRange,
} from './capabilities/engine.js';

export type {
  Conversion,
  ConversionRequest,
  DocumentConverter,
  OfficeFormat,
} from './capabilities/document-converter.js';
export { OFFICE_FORMATS, supportsConversion } from './capabilities/document-converter.js';
export type { DocumentProperties, W3cDate } from './capabilities/document-properties.js';
export { NO_PROPERTIES } from './capabilities/document-properties.js';

export type {
  DecryptionRequest,
  DocumentPermissions,
  EncryptionRequest,
  PageRotation,
  PdfStructureTool,
  ScannedDocument,
  ScannedPage,
  ScanPlacement,
  OverlayRequest,
  StructureRequest,
} from './capabilities/pdf-structure-tool.js';
export { ALL_PERMISSIONS } from './capabilities/pdf-structure-tool.js';

export type {
  OcrEngine,
  PageImageFormat,
  Recognition,
  RecognitionLanguage,
  RecognitionRequest,
  RecognizedLine,
  RecognizedParagraph,
  RecognizedWord,
  TextLayerPage,
  TextLayerRequest,
} from './capabilities/ocr-engine.js';
export { RECOGNITION_LANGUAGES } from './capabilities/ocr-engine.js';

export type { PageDrawing, PageImage, PageRasterizer, RasterRequest } from './capabilities/page-rasterizer.js';

export type { LayoutReader, LayoutRequest, RecognisedCell, RecognisedTable } from './capabilities/layout-reader.js';
export type { CellValue, NumberStyle, SheetCell, SheetTable } from './office/tables.js';
export { sheetTables } from './office/tables.js';
export type { WorkbookRequest } from './office/workbook.js';
export { workbookOf } from './office/workbook.js';

export type { HtmlRenderer, RenderPageSize, RenderRequest, RenderSource } from './capabilities/html-renderer.js';
// SEC-06's rule on an address, for a submission to be refused before it is queued. The same
// rule the renderer applies to every request a page makes.
export type { AddressRefusal } from './capabilities/address-policy.js';
export { allowlistOf, refusalFor } from './capabilities/address-policy.js';

export type { JobSandbox, SandboxJob, SandboxProgram } from './capabilities/job-sandbox.js';
export { ECHO_PROGRAM, SCRATCH_INPUT, SCRATCH_OUTPUT } from './capabilities/job-sandbox.js';

export type { ChromiumSettings } from './chromium/chromium.js';
export { ChromiumHtmlRenderer } from './chromium/chromium.js';
export type { DoclingSettings } from './docling/docling.js';
export { DoclingLayoutEngine } from './docling/docling.js';
export type { LibreOfficeSettings } from './libreoffice/libreoffice.js';
export { LibreOfficeConverter } from './libreoffice/libreoffice.js';
export type { PdfiumSettings } from './pdfium/pdfium.js';
export { PdfiumRasterizer } from './pdfium/pdfium.js';
export type { QpdfSettings } from './qpdf/qpdf.js';
export { QpdfStructureTool } from './qpdf/qpdf.js';
export type { Launcher } from './process/launcher.js';
export type { ContainerIsolation, ContainerSettings } from './sandbox/container.js';
export { ContainerJobSandbox, ContainerLauncher } from './sandbox/container.js';
export type { TesseractSettings } from './tesseract/tesseract.js';
export { TesseractOcrEngine } from './tesseract/tesseract.js';

export { ENGINE_REGISTER } from './register.js';
