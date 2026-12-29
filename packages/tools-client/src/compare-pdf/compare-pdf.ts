/**
 * Compare PDF — FR-125.
 *
 * Two documents in, one comparison out: the text of both, side by side, with what was removed
 * struck through on the left and what was added underlined on the right. `comparison.ts` lines
 * the texts up, `diff.ts` finds the differences, and `report.ts` writes the page, which is the
 * output (`report.ts` argues why the view and the file are one thing).
 *
 * ## Order is meaning
 *
 * The first document is the earlier version and the second the later: "removed" and "added" are
 * only true in that direction. The route lets the user swap them before running, and the
 * programmatic interface takes them in the order given.
 *
 * ## What it refuses
 *
 * Exactly two PDFs. Either document without a text layer is refused with `no-text-layer`: a scan
 * compared against anything would report its whole counterpart as added, which reads as a
 * finding when it is a limitation. An encrypted or damaged document is refused as such, whichever
 * of the two it is. Two identical documents are not refused — "no differences" is the answer the
 * user may well have come for, and the page says so.
 *
 * > FR-125, FR-100, INV-1, INV-6, UI-04, UI-10, FR-601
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
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
  type ToolProgress,
} from '@misterpdf/core';

import { checkTextLayer, extractText, type DocumentText, type TextDocumentOpener } from '../text/extract.js';
import { compareDocuments } from './comparison.js';
import { reportHtml, type CompareReportLabels } from './report.js';

const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/** What Compare takes: the report's words, from the caller's catalogue (see `report.ts`). */
export interface ComparePdfOptions {
  readonly labels: CompareReportLabels;
}

/** Read one document, reporting its progress as one half of the whole. */
async function readHalf(
  bytes: Uint8Array,
  half: 0 | 1,
  ctx: ToolContext,
  open: TextDocumentOpener | undefined,
): Promise<DocumentText> {
  const halfCtx: ToolContext = {
    signal: ctx.signal,
    onProgress: (progress: ToolProgress) => {
      // Two reads, one bar: each read's pages fill its half. The load report of the second
      // document is not passed on, so the bar does not fall back to indeterminate halfway.
      if (progress.determinacy === 'determinate') {
        ctx.onProgress({
          determinacy: 'determinate',
          stage: 'process',
          completed: half * progress.total + progress.completed,
          total: 2 * progress.total,
        });
      } else if (half === 0) {
        ctx.onProgress(progress);
      }
    },
  };
  const text = await extractText({ bytes, pages: 'all', styles: 'size' }, halfCtx, open);
  const empty = checkTextLayer(text);
  if (empty !== undefined) throwToolError(empty);
  return text;
}

/** Run Compare with the reader's opener exposed, for the suite. Not exported from the package. */
export async function runComparePdf(
  input: ToolInput,
  options: ComparePdfOptions,
  ctx: ToolContext,
  open?: TextDocumentOpener,
): Promise<ToolOutput> {
  const sources = input.documents;
  const wrongCount = checkDocumentCount(sources, { min: 2, max: 2 });
  if (wrongCount !== undefined) throwToolError(wrongCount);
  const wrongFormat = checkAcceptedFormats(sources, ACCEPTED_FORMATS);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);
  const [before, after] = sources;
  if (before === undefined || after === undefined) {
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }

  const beforeText = await readHalf(before.bytes, 0, ctx, open);
  const afterText = await readHalf(after.bytes, 1, ctx, open);

  ctx.signal.throwIfAborted();
  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
  const comparison = compareDocuments(beforeText, afterText);
  const html = reportHtml(comparison, { before: before.name, after: after.name }, options.labels);

  const beforeStem = stemOf(before.name, before.format);
  const afterStem = stemOf(after.name, after.format);
  return {
    documents: [
      {
        suggestedName: derivedName(beforeStem, afterStem === beforeStem ? ['compared'] : ['vs', afterStem], 'html'),
        bytes: asFileContent(new TextEncoder().encode(html)),
        format: 'html',
      },
    ],
  };
}

/** Compare PDF. */
export const comparePdf: ToolModule<ComparePdfOptions> = defineTool<ComparePdfOptions>({
  id: 'compare-pdf',
  run: (input: ToolInput, options: ComparePdfOptions, ctx: ToolContext): Promise<ToolOutput> =>
    runComparePdf(input, options, ctx),
});
