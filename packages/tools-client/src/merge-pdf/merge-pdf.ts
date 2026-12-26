/**
 * Merge PDF — FR-101.
 *
 * Combine two or more PDFs into one, in the order they arrive. A tool is
 * `(buffers, options) => buffers` (INV-1): the order is the order of `input.documents`,
 * decided by the interface before anything is handed over, so there is nothing here that
 * knows what a drag is.
 *
 * ## Why there are no options
 *
 * Reordering is the only choice a user makes, and it is expressed as the order of the
 * input rather than as a permutation in the options. One representation of the order, in
 * the one place that has to be right. An `order: number[]` option would be a second, and
 * the two would disagree the first time a file was removed between the two.
 *
 * ## Memory
 *
 * Each source is loaded, copied into the output, and dropped before the next is loaded —
 * rather than loading all of them and then copying. OI-03 measured that pattern on the
 * other engine arm and found peak live memory roughly halved by releasing each input as
 * soon as its content had been taken, which is the same shape of saving for the same
 * reason. HW-02 budgets 512MB for files up to 50MB on a mid-range Android device, and
 * holding thirty parsed documents at once to save a few lines is how that budget goes.
 *
 * ## Determinacy
 *
 * UI-04 wants determinate progress where progress is measurable. The document count is
 * known before any work starts, so copying is reported determinately against it. Writing
 * the output is one opaque call whose duration is not divisible, so it is reported
 * indeterminately — which is honest, and better than a bar that sits at 95% (see
 * `ToolProgress`).
 *
 * > FR-100, FR-101, INV-1, UI-04, HW-02, PR-06, PR-12, DC-06
 */

import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  asFileName,
  createError,
  defineTool,
  ToolErrorException,
  type FormatId,
  type NoOptions,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from './errors.js';

/**
 * What this tool accepts.
 *
 * Also the `accepted` list in the `UnsupportedFormat` error below, so a file rejected
 * here is rejected with the same set the registry advertises for the route. The registry
 * is the source of truth for what intake offers; this is the tool refusing to trust it,
 * because a tool is also reachable from the server-side equivalent and the programmatic
 * interface (FR-601), neither of which goes through that registry.
 */
const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/** The extension the output carries, lower case, as the format is written everywhere. */
const PDF_EXTENSION = '.pdf'; // config-exempt: file extension of the format, ISO 32000-1

/**
 * What to call the merged file.
 *
 * Derived from the first input's name, which is the one thing the contract says a tool
 * may use a file name for. A user who merged `invoice-january.pdf` with two others gets
 * `invoice-january-merged.pdf` and can tell at a glance which merge it was; a fixed
 * `merged.pdf` collides in the downloads folder on the second attempt, which is the state
 * most people's downloads folder is actually in.
 *
 * The name never leaves the device: it is a suggestion for a save dialog, and INV-6 keeps
 * it out of logs, errors and analytics by branding rather than by discipline.
 */
function suggestedName(firstName: string): string {
  const withoutExtension = firstName.toLowerCase().endsWith(PDF_EXTENSION)
    ? firstName.slice(0, -PDF_EXTENSION.length)
    : firstName;
  const trimmed = withoutExtension.trim();
  const stem = trimmed.length > 0 ? trimmed : 'document';
  return `${stem}-merged${PDF_EXTENSION}`;
}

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
    // registry keeps the action unavailable until there are two files — but the server-side
    // equivalent and the programmatic interface can (FR-601), and they are better served by
    // `invalid_input` than by the `internal_error` an unguarded run would eventually
    // produce. One document is not an error: it merges to a copy of itself, which is what
    // the operation means. "Two or more" is FR-101's description of the *interface*, and
    // it is stated there as an affordance rather than here as a failure (UI-10).
    if (sources.length === 0) {
      throw new ToolErrorException(
        createError('InvalidInput', { expectation: 'file-selection' }),
      );
    }

    // Formats are established by content inspection before a tool is called (FR-220), so
    // this is a contract check rather than a sniff: the tool does not re-inspect, it
    // refuses to proceed on a claim it cannot honour.
    for (const source of sources) {
      if (!ACCEPTED_FORMATS.includes(source.format)) {
        throw new ToolErrorException(
          createError('UnsupportedFormat', {
            detected: source.format,
            accepted: ACCEPTED_FORMATS,
          }),
        );
      }
    }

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

      // Two load options, both load-bearing.
      //
      // `ignoreEncryption` stays off. With it on, pdf-lib parses an encrypted document's
      // structure and then produces garbled pages, because the content streams are still
      // encrypted — a silent wrong answer in place of a message telling the user to unlock
      // the file first (FR-117, UI-10).
      //
      // `throwOnInvalidObject` is turned on, and its default is off. By default pdf-lib
      // recovers from an object it cannot parse: it warns, guesses at the object's extent,
      // and carries on. Measured, that is what a truncated PDF does — it merges, silently,
      // into a finished document with damage in the middle. Between a wrong answer nobody
      // notices and a message saying the document is damaged, UI-10 asks for the message.
      //
      // The trade is real and worth stating: some documents with minor faults that pdf-lib
      // could have recovered from will now be rejected, and competitors are lenient here.
      // The honest position is that nobody has measured how often that recovery produces a
      // *correct* result, and a document tool should not quietly return a document the user
      // did not ask for. Revisit with a real corpus (OI-03).
      let document: PDFDocument;
      try {
        document = await PDFDocument.load(source.bytes, { throwOnInvalidObject: true });
      } catch (thrown: unknown) {
        // A tool that was asked to stop while a document was loading has not failed.
        // `throwIfAborted` above cannot catch an abort that lands mid-await, so the state of
        // the signal is checked again before anything is classified as a failure.
        ctx.signal.throwIfAborted();
        throw new ToolErrorException(classifyDocumentFailure(thrown, 'load'));
      }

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
        throw new ToolErrorException(classifyDocumentFailure(thrown, 'page-tree'));
      }
      // `document` goes out of scope here and nothing else refers to it, which is the point
      // of loading inside the loop rather than above it.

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

    let bytes: Uint8Array;
    try {
      bytes = await merged.save();
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      // Writing fails for a different reason than reading does: by this point the document
      // is well formed and what runs out is room to serialise it. The stage is `assemble`
      // because that is where it happened, and REL-03 asks for the stage so the user is
      // told which part of the operation the device could not finish.
      if (thrown instanceof RangeError) {
        throw new ToolErrorException(createError('OutOfMemory', { stage: 'assemble' }));
      }
      throw new ToolErrorException(createError('Internal', {}));
    }

    // `sources[0]` is `InputDocument | undefined` under `noUncheckedIndexedAccess`, and
    // the empty case is already refused above — handled rather than asserted away.
    const first = sources[0];

    return {
      documents: [
        {
          suggestedName: asFileName(suggestedName(first === undefined ? '' : first.name)),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
