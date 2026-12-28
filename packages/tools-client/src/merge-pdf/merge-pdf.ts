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
 * The fewest documents merging is defined for.
 *
 * One, and it is the operation's own definition rather than a policy: a single document
 * merges to a copy of itself, which is a perfectly well-formed thing for a programmatic
 * caller to ask for (FR-601). Zero is not — there is no merging of nothing — so this is the
 * floor a caller's own bound is raised to rather than a default it replaces.
 */
const CONTRACT_MINIMUM = 1; // config-exempt: the operation's definition, not a tunable limit

/**
 * What merging can be told about the selection it is given — D-17.
 *
 * One option, and it exists because two bounds used to travel by two different routes.
 * Split's output bound reached the tool as an option, assembled by the route from
 * configuration; merge's input bound reached the *island* as a prop, was read by the
 * affordance that greys out the action, and never reached the tool at all — which left
 * FR-101's "two or more" stated in the interface and nowhere else. The registry declares it,
 * the mount passes it, the tool enforces it.
 *
 * ## Why it is optional when the registry's field is not
 *
 * Because an omission means opposite things in the two places, and this is the one piece of
 * reasoning worth keeping straight between them. On a registry entry, `maximumDocuments` is
 * the declaration: a missing one would mean "accept anything", which is the unsafe reading,
 * so the type makes saying it compulsory. Here, a missing one means "the caller has no bound
 * of its own", and what the tool falls back to is `CONTRACT_MINIMUM` — the safest answer
 * there is. A programmatic caller has no route policy to express and should not have to
 * invent one.
 */
export interface MergePdfOptions {
  /**
   * The fewest documents the caller will accept, where it has an opinion.
   *
   * The web route passes `2` from its registry entry (FR-101). Never *below* the contract
   * minimum: a caller asking for zero is asking for something the operation does not have,
   * and is raised to the floor rather than refused, because the refusal they would then get
   * for sending no documents is the same one and says the same thing.
   */
  readonly minimumDocuments?: number;
}

/** Merge PDF. */
export const mergePdf: ToolModule<MergePdfOptions> = defineTool<MergePdfOptions>({
  id: 'merge-pdf',
  run: async (input: ToolInput, options: MergePdfOptions, ctx: ToolContext): Promise<ToolOutput> => {
    const sources = input.documents;

    // The wrong number of documents, against the caller's bound where it declared one and the
    // operation's own floor otherwise. The interface cannot produce either refusal —
    // `minimumDocuments` keeps the action unavailable until the selection is long enough, and
    // intake refuses the files past `maximumDocuments` — but FR-601's two callers can, and
    // they are better served by `invalid_input` than by the `internal_error` an unguarded run
    // would eventually produce. There is still no maximum: merge's ceiling is what the device
    // can hold, which is bytes rather than files (HW-02).
    const declaredMinimum = options.minimumDocuments ?? CONTRACT_MINIMUM;
    const wrongCount = checkDocumentCount(sources, {
      min: Math.max(CONTRACT_MINIMUM, declaredMinimum),
    });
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
