/**
 * Merge PDF — FR-101.
 *
 * Combine two or more PDFs into one, in the order they arrive. A tool is
 * `(buffers, options) => buffers` (INV-1): the order is the order of `input.documents`,
 * decided by the interface before anything is handed over, so there is nothing here that
 * knows what a drag is.
 *
 * ## What is left here, after the kernel
 *
 * The transformation and nothing else. Opening a document with the two load options that
 * matter, writing one out, classifying what pdf-lib throws, checking the input against the
 * contract, and deriving an output name are all shared — `../pdf-lib/` and `packages/core`
 * — because every one of them was written twice and the second copy is the one that gets
 * missed when a dependency rewords a message. What a merge *is* — copy every page of every
 * input into one document, in order — is this file.
 *
 * ## Why there are no options
 *
 * Reordering is the only choice a user makes, and it is expressed as the order of the
 * input rather than as a permutation in the options. One representation of the order, in
 * the one place that has to be right. An `order: number[]` option would be a second, and
 * the two would disagree the first time a file was removed between them.
 *
 * ## Memory
 *
 * Each source is loaded, copied into the output, and dropped before the next is loaded —
 * rather than loading all of them and then copying. OI-03 measured that pattern on the
 * other engine arm and found peak live memory roughly halved by releasing each input as
 * soon as its content had been taken. HW-02 budgets 512MB for files up to 50MB on a
 * mid-range Android device, and holding thirty parsed documents at once to save a few lines
 * is how that budget goes.
 *
 * ## Determinacy
 *
 * UI-04 wants determinate progress where progress is measurable. The document count is
 * known before any work starts, so copying is reported determinately against it. Writing
 * the output is one opaque call whose duration is not divisible, so it is reported
 * indeterminately — which is honest, and better than a bar that sits at 95%.
 *
 * > FR-100, FR-101, INV-1, UI-04, HW-02, PR-06, PR-12, DC-06
 */

import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  checkAcceptedFormats,
  createError,
  defineTool,
  checkDocumentCount,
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

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { loadDocument, saveDocument } from '../pdf-lib/document.js';

/**
 * What this tool accepts.
 *
 * Also the `accepted` list in the `UnsupportedFormat` error a refusal produces, so a file
 * rejected here is rejected with the same set the registry advertises for the route. The
 * registry is the source of truth for what intake offers; this is the tool refusing to
 * trust it, because a tool is also reachable from the server-side equivalent and the
 * programmatic interface (FR-601), neither of which goes through that registry.
 */
const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/**
 * Merge PDF.
 *
 * `NoOptions` rather than an empty interface of its own: `defineTool` checks the options
 * type with `PlainOptions`, and the alias is what the contract names for a tool that takes
 * none.
 */
export const mergePdf: ToolModule<NoOptions> = defineTool<NoOptions>({
  id: 'merge-pdf',
  run: async (input: ToolInput, _options: NoOptions, ctx: ToolContext): Promise<ToolOutput> => {
    const sources = input.documents;

    // Nothing to merge. The interface cannot produce this — `minimumDocuments` in the
    // registry keeps the action unavailable until there are two files — but FR-601's two
    // callers can, and they are better served by `invalid_input` than by the
    // `internal_error` an unguarded run would eventually produce. One document is not an
    // error: it merges to a copy of itself, which is what the operation means. "Two or
    // more" is FR-101's description of the *interface*, stated there as an affordance
    // rather than here as a failure (UI-10). So there is no maximum either.
    const wrongCount = checkDocumentCount(sources, { min: 1 });
    if (wrongCount !== undefined) throwToolError(wrongCount);

    const wrongFormat = checkAcceptedFormats(sources, ACCEPTED_FORMATS);
    if (wrongFormat !== undefined) throwToolError(wrongFormat);

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'load',
      completed: 0,
      total: sources.length,
    });

    const merged = await PDFDocument.create();

    for (const [index, source] of sources.entries()) {
      // Cancellation, checked between units of work: the standard `AbortSignal` method,
      // and the whole convention. The worker side sees the signal is set and reports the
      // run as stopped, whatever was thrown on the way out, so a tool does not have to
      // invent a kind for something that is not a failure.
      ctx.signal.throwIfAborted();

      const document = await loadDocument(source.bytes, ctx);

      // Separate from the load, so that an unrecognised failure here is attributed to the
      // page tree rather than to the bytes. The distinction is not cosmetic: see
      // `DocumentPhase`. A file that is a header and nothing else loads cleanly and fails
      // here, and the user is owed "this document is damaged" rather than "our fault".
      try {
      const pages = await merged.copyPages(document, document.getPageIndices());
      for (const page of pages) {
        merged.addPage(page);
      }
      } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
      }
      // `document` goes out of scope here and nothing else refers to it, which is the
      // point of loading inside the loop rather than above it.

      ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: index + 1,
      total: sources.length,
      });
    }

    ctx.signal.throwIfAborted();

    // One opaque call, so nothing measurable to report against (UI-04).
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(merged, ctx);

    // `sources[0]` is `InputDocument | undefined` under `noUncheckedIndexedAccess`, and
    // the empty case is already refused above — handled rather than asserted away, with
    // the same kind that check would have produced.
    const first = sources[0];
    if (first === undefined) {
      throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
    }

    return {
      documents: [
        {
          // Derived from the first input's name, which is the one thing the contract says a
          // tool may use a file name for. A user who merged `invoice-january.pdf` can tell
          // at a glance which merge this was; a fixed `merged.pdf` collides in the downloads
          // folder on the second attempt, which is the state most people's downloads folder
          // is actually in. INV-6 keeps the name out of logs, errors and analytics by
          // branding rather than by discipline.
          suggestedName: derivedName(stemOf(first.name, first.format), ['merged'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
