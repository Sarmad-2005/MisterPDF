/**
 * PDF to text — FR-123.
 *
 * The document's text layer, as a plain UTF-8 file. Everything that reads the PDF lives in
 * `../text/`; this module decides how the lines and paragraphs it finds are written down.
 *
 * ## What the file looks like
 *
 * A line in the document is a line in the file, so a list, an address or a table row reads the
 * way it was laid out. A paragraph break is a blank line, and so is a page break: a form feed is
 * what older extractors put between pages, and on the phones and laptops this product is
 * measured on it opens as a box or a question mark in the middle of somebody's text.
 *
 * UTF-8 with no byte-order mark. Every current editor reads it as UTF-8 without one, and a mark
 * at the start of a file is three invisible bytes that break the first line of anything a
 * script does with it. Urdu and Arabic come out in logical order, which pdf.js restores.
 *
 * ## Nothing is not a result
 *
 * A scanned document has no text layer, and a run that handed back an empty file would look to
 * the user exactly like one that lost their text. It is refused with `no-text-layer`, whose
 * message says the pages are pictures — the user's next step is a different file or OCR (FR-208),
 * not a second attempt here.
 *
 * > FR-123, FR-100, INV-1, INV-6, UI-04, UI-10, FR-601
 */

import {
  asFileContent,
  checkAcceptedFormats,
  checkDocumentCount,
  createError,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  type FormatId,
  type NoOptions,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { checkTextLayer, extractText, type DocumentText, type TextDocumentOpener } from '../text/extract.js';
import { linesOf, paragraphsOf } from '../text/lines.js';

const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/** PDF to text takes no options: the whole text layer, every page, is the operation. */
export type PdfToTextOptions = NoOptions;

/**
 * The text of a read document, as the file will hold it.
 *
 * Exported for the suite, which asserts the layout without a round trip through bytes.
 */
export function plainTextOf(text: DocumentText): string {
  const pages = text.pages
    .map((page) =>
      paragraphsOf(linesOf(page), page)
        .map((paragraph) => paragraph.map((line) => line.text).join('\n'))
        .join('\n\n'),
    )
    .filter((page) => page.length > 0);
  return pages.length === 0 ? '' : `${pages.join('\n\n')}\n`;
}

/** Run PDF to text with the reader's opener exposed, for the suite. Not exported from the package. */
export async function runPdfToText(
  input: ToolInput,
  ctx: ToolContext,
  open?: TextDocumentOpener,
): Promise<ToolOutput> {
  const sources = input.documents;
  const wrongCount = checkDocumentCount(sources, { min: 1, max: 1 });
  if (wrongCount !== undefined) throwToolError(wrongCount);
  const wrongFormat = checkAcceptedFormats(sources, ACCEPTED_FORMATS);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);
  const source = sources[0];
  if (source === undefined) throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));

  const text = await extractText({ bytes: source.bytes, pages: 'all', styles: 'size' }, ctx, open);
  const empty = checkTextLayer(text);
  if (empty !== undefined) throwToolError(empty);

  ctx.signal.throwIfAborted();
  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
  const bytes = new TextEncoder().encode(plainTextOf(text));

  return {
    documents: [
      {
        suggestedName: derivedName(stemOf(source.name, source.format), [], 'txt'),
        bytes: asFileContent(bytes),
        format: 'txt',
      },
    ],
  };
}

/** PDF to text. */
export const pdfToText: ToolModule<PdfToTextOptions> = defineTool<PdfToTextOptions>({
  id: 'pdf-to-text',
  run: (input: ToolInput, _options: PdfToTextOptions, ctx: ToolContext): Promise<ToolOutput> =>
    runPdfToText(input, ctx),
});
