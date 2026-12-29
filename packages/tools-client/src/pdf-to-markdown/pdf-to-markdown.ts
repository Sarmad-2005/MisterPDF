/**
 * PDF to Markdown — FR-124.
 *
 * The text layer, with the structure a reader sees recovered from how the text looks: headings,
 * lists, code and paragraphs. `markdown.ts` holds the inference and argues each rule; this is
 * the tool around it, and it differs from PDF to text in one respect that costs something.
 *
 * ## Why this route reads font weight and PDF to text does not
 *
 * A heading set in bold at body size is common — section headings in contracts and reports
 * usually are — and the only way to see it is the font's weight, which pdf.js learns by loading
 * the page's fonts. That is a second walk over every page (`text/extract.ts`), paid here because
 * the structure is the operation, and not paid on routes that only want the words.
 *
 * A scan is refused with `no-text-layer`, for PDF to text's reason.
 *
 * > FR-124, FR-100, INV-1, INV-6, UI-04, UI-10, FR-601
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

import { checkTextLayer, extractText, type TextDocumentOpener } from '../text/extract.js';
import { markdownOf } from './markdown.js';

const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/** PDF to Markdown takes no options: the inference is the operation. */
export type PdfToMarkdownOptions = NoOptions;

/** Run PDF to Markdown with the reader's opener exposed, for the suite. Not exported from the package. */
export async function runPdfToMarkdown(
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

  const text = await extractText(
    { bytes: source.bytes, pages: 'all', styles: 'size-and-weight' },
    ctx,
    open,
  );
  const empty = checkTextLayer(text);
  if (empty !== undefined) throwToolError(empty);

  ctx.signal.throwIfAborted();
  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
  const bytes = new TextEncoder().encode(markdownOf(text));

  return {
    documents: [
      {
        suggestedName: derivedName(stemOf(source.name, source.format), [], 'md'),
        bytes: asFileContent(bytes),
        format: 'md',
      },
    ],
  };
}

/** PDF to Markdown. */
export const pdfToMarkdown: ToolModule<PdfToMarkdownOptions> = defineTool<PdfToMarkdownOptions>({
  id: 'pdf-to-markdown',
  run: (input: ToolInput, _options: PdfToMarkdownOptions, ctx: ToolContext): Promise<ToolOutput> =>
    runPdfToMarkdown(input, ctx),
});
