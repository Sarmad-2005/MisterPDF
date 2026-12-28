/**
 * Split PDF — FR-102.
 *
 * Divide one PDF by page range, by fixed interval, or at its bookmarks, and return the
 * pieces as separate documents or as one archive. A tool is `(buffers, options) => buffers`
 * (INV-1), so which pages go where is decided entirely from the options and the document,
 * and there is nothing here that knows what a form control is.
 *
 * ## What is left here, after the kernel
 *
 * Three phases and no branching on mode: resolve the options and the document into a plan,
 * build each piece of the plan, then deliver. Everything that knows the modes apart is in
 * `options.ts` and `bookmarks.ts`; everything that is about pdf-lib rather than about
 * splitting — the two load options, writing a document out, classifying what the library
 * throws — is in `../pdf-lib/`, shared with every other tool built on it.
 *
 * ## How this differs from merge, which is why it was built second
 *
 * Three ways, and each one exercises a part of the contract that merge left untested.
 *
 *   - **Many outputs instead of one.** `ToolOutput.documents` has always been a list; merge
 *     returns one entry and never exercised the rest.
 *   - **Options that change the output count.** Merge has none at all — the user's one
 *     choice is the order of the input. Here the output count is a function of the options
 *     *and* the document, which means it is not known until the file is parsed.
 *   - **A different progress shape.** Merge knows its total before it reads a byte, so its
 *     first report is determinate. Split cannot: the number of pieces depends on a page
 *     count, so the first report is indeterminate and determinacy only arrives afterwards.
 *     `ToolProgress` permits exactly that and needed no change for it, which is the
 *     strongest single piece of evidence that the contract is right.
 *
 * ## Memory
 *
 * The source document is loaded once and every piece is copied out of it, which is the
 * opposite of merge's pattern and forced by the problem: merge drops each input as soon as
 * its pages are taken, while split needs the source until the last piece is built. Each
 * piece *is* released as soon as it is serialised — the `PDFDocument` goes out of scope and
 * only its bytes are kept — so the live set is the source plus one piece plus the bytes
 * handed back, not the source plus every piece.
 *
 * That still leaves the finished bytes of every piece held at once, which is unavoidable:
 * a tool returns its output, and until it returns, it holds it. It is why the output count
 * is capped (`maxDocuments`) rather than left to the document.
 *
 * > FR-100, FR-102, INV-1, UI-04, UI-05, HW-02, PR-06, PR-12, DC-06, FR-601
 */

import type { PDFDocument } from 'pdf-lib';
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
  type OutputDocument,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { loadDocument, newDocument, saveDocument } from '../pdf-lib/document.js';
import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { packArchiveOrRefuse } from '../packing/archive.js';
import { readBookmarks } from './bookmarks.js';
import { planSplit, type SplitPdfOptions, type SplitPiece } from './options.js';

/**
 * What this tool accepts.
 *
 * Also the `accepted` list in the `UnsupportedFormat` error a refusal produces, so a file
 * rejected here is rejected with the same set the registry advertises for the route. The
 * tool holds its own copy rather than reading the registry, because FR-601's two callers
 * do not go through one.
 */
const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/**
 * What to call one piece.
 *
 * The label comes from the plan: a page range for the range and interval modes, a bookmark
 * title where there is a usable one. Two pieces can still suggest the same name — two
 * chapters called "Notes" — so the ordinal is always present. Padded, so that a folder of
 * twelve pieces sorts 01, 02, … 12 rather than 1, 10, 11, 12, 2.
 *
 * **The ordinal is here and nowhere else.** The archive used to prefix a second one, which
 * produced `1-report-01-1-3.pdf`; `packages/archive` now takes the name as given, because
 * `delivery: 'files'` has no archive at all and those pieces have to sort in the user's
 * downloads folder just as much (D-10).
 */
function pieceName(stem: string, piece: SplitPiece, ordinal: number, total: number): OutputDocument['suggestedName'] {
  const width = String(total).length;
  return derivedName(stem, [String(ordinal).padStart(width, '0'), piece.label], 'pdf');
}

/** Split PDF. */
export const splitPdf: ToolModule<SplitPdfOptions> = defineTool<SplitPdfOptions>({
  id: 'split-pdf',
  run: async (
    input: ToolInput,
    options: SplitPdfOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const sources = input.documents;

    // Exactly one document. The interface cannot produce anything else — intake on this
    // route replaces the selection rather than adding to it — but FR-601's two callers can,
    // and `invalid_input` is an answer they can act on where `internal_error` is not. Note
    // the contrast with merge, which accepts any number and treats one as a copy: there is
    // no sensible reading of "split these two documents" into a single operation, because
    // the page numbers the user typed would refer to two different documents.
    const wrongCount = checkDocumentCount(sources, { min: 1, max: 1 });
    if (wrongCount !== undefined) throwToolError(wrongCount);

    const wrongFormat = checkAcceptedFormats(sources, ACCEPTED_FORMATS);
    if (wrongFormat !== undefined) throwToolError(wrongFormat);

    // `sources[0]` is `InputDocument | undefined` under `noUncheckedIndexedAccess`, and the
    // length is already established — handled rather than asserted away.
    const source = sources[0];
    if (source === undefined) {
      throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
    }

    // Indeterminate, and this is the first place split's progress differs from merge's.
    // Merge reports `0 of 10` before it starts, because it knows the total. Split cannot
    // know how many pieces there will be until the document has been parsed, in any of the
    // three modes, so saying so is more honest than a determinate report against a total
    // that is about to change (UI-04).
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'load' });
    ctx.signal.throwIfAborted();

    const document = await loadDocument(source.bytes, ctx);

    // Separate from the load, so that an unrecognised failure here is attributed to the
    // page tree rather than to the bytes — a file that is a header and nothing else loads
    // cleanly and fails on this call. See `DocumentPhase` in `../pdf-lib/errors.ts`.
    let pageCount: number;
    let bookmarks: readonly { readonly startPage: number; readonly title: string }[];
    try {
      pageCount = document.getPageCount();
      // Reading the outline is defensive throughout and returns an empty list rather than
      // throwing, so a malformed outline cannot fail a split by page range. It is inside
      // the `try` anyway, because it walks the same page tree.
      bookmarks = readBookmarks(document);
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
    }

    // Now the total is knowable, and the plan is resolved before a single page is copied.
    // An invalid range, an interval that would produce more pieces than the device can
    // hold, a bookmark mode on a document with no bookmarks: all refused here, having spent
    // one parse rather than a minute of copying.
    const plan = planSplit(options, pageCount, bookmarks);
    if (!plan.ok) throwToolError(plan.error);
    const pieces = plan.pieces;

    const stem = stemOf(source.name, source.format);
    const produced: OutputDocument[] = [];

    for (const [index, piece] of pieces.entries()) {
      // Cancellation, checked between units of work. A piece is the unit: the user pressed
      // stop, and finishing the one in flight is cheaper than tearing the worker down.
      ctx.signal.throwIfAborted();

      let output: PDFDocument;
      try {
        output = await newDocument();
        const copied = await output.copyPages(document, [...piece.pageIndices]);
        for (const page of copied) {
          output.addPage(page);
        }
      } catch (thrown: unknown) {
        ctx.signal.throwIfAborted();
        throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
      }

      // `saveDocument` reaches `OutOfMemory` at `assemble` for a failed allocation, which
      // is what writing a piece runs out of — the source is well formed by this point and
      // what is short is room to serialise. `output` and the copied pages go out of scope
      // immediately afterwards; only the bytes are kept.
      const bytes = await saveDocument(output, ctx);

      produced.push({
        suggestedName: pieceName(stem, piece, index + 1, pieces.length),
        bytes: asFileContent(bytes),
        format: 'pdf',
      });

      // Determinate from here, against a total that is now known. The stage is `process`
      // for every piece: `assemble` is reserved for the archive, which is the only part of
      // this run that is one indivisible call.
      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: index + 1,
        total: pieces.length,
      });
    }

    if (options.delivery === 'files') {
      return { documents: produced };
    }

    ctx.signal.throwIfAborted();

    // One opaque call over every piece at once, so nothing measurable to report against
    // (UI-04). This is also the run's largest single allocation, which is why it is the one
    // step reported at `assemble`.
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });

    return {
      documents: [
        {
          suggestedName: derivedName(stem, [], 'zip'),
          bytes: await packArchiveOrRefuse(produced),
          format: 'zip',
        },
      ],
    };
  },
});
