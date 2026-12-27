/**
 * Split PDF — FR-102.
 *
 * Divide one PDF by page range, by fixed interval, or at its bookmarks, and return the
 * pieces as separate documents or as one archive. A tool is `(buffers, options) => buffers`
 * (INV-1), so which pages go where is decided entirely from the options and the document,
 * and there is nothing here that knows what a form control is.
 *
 * ## How this differs from merge, which is why it was built second
 *
 * Three ways, and each one exercises a part of the contract that merge left untested.
 *
 *   - **Many outputs instead of one.** `ToolOutput.documents` has always been a list; merge
 *     returns one entry and never exercised the rest. UI-05's "download all as a ZIP" and
 *     `transferableBuffers`' deduplication were written for this case and had no caller.
 *   - **Options that change the output count.** Merge has none at all — the user's one
 *     choice is the order of the input. Here the output count is a function of the options
 *     *and* the document, which means it is not known until the file is parsed.
 *   - **A different progress shape.** Merge knows its total before it reads a byte, so its
 *     first report is determinate. Split cannot: the number of pieces depends on a page
 *     count, so the first report is indeterminate and determinacy only arrives afterwards.
 *     `ToolProgress` permits exactly that and had never been asked to.
 *
 * ## Deliberately standalone
 *
 * This tool shares no code with Merge PDF. The error classifier beside it is a copy of
 * merge's, the fixtures are a copy of merge's, and the archive packer overlaps one in
 * `packages/ui`. That is the exercise rather than an oversight: two real implementations are
 * the evidence an abstraction should be derived from, and `docs/duplication-report.md`
 * records what the two of them have in common and where each piece belongs.
 *
 * ## Memory
 *
 * The source document is loaded once and every piece is copied out of it, which is the
 * opposite of merge's pattern and forced by the problem: merge drops each input as soon as
 * its pages are taken, while split needs the source until the last piece is built. Each
 * piece *is* released as soon as it is serialised — the `PDFDocument` goes out of scope and
 * only its bytes are kept — so the live set is the source plus one piece plus the bytes
 * handed back, not the source plus every piece. HW-02 budgets 512MB for a 50MB file on a
 * mid-range Android device, and the output bytes alone can approach the size of the input.
 *
 * That still leaves the finished bytes of every piece held at once, which is unavoidable:
 * a tool returns its output, and until it returns, it holds it. It is why the output count
 * is capped (`maxDocuments`) rather than left to the document.
 *
 * > FR-100, FR-102, INV-1, UI-04, UI-05, HW-02, PR-06, PR-12, DC-06, FR-601
 */

import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  asFileName,
  createError,
  defineTool,
  ToolErrorException,
  type FormatId,
  type OutputDocument,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { packArchiveOrRefuse } from './archive.js';
import { readBookmarks } from './bookmarks.js';
import { classifyDocumentFailure } from './errors.js';
import { planSplit, type SplitPdfOptions, type SplitPiece } from './options.js';

/**
 * What this tool accepts.
 *
 * Also the `accepted` list in the `UnsupportedFormat` error below, so a file rejected here
 * is rejected with the same set the registry advertises for the route. The registry is the
 * source of truth for what intake offers; this is the tool refusing to trust it, because a
 * tool is also reachable from the server-side equivalent and the programmatic interface
 * (FR-601), neither of which goes through that registry.
 */
const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/** The extension a piece carries, lower case, as the format is written everywhere. */
const PDF_EXTENSION = '.pdf'; // config-exempt: file extension of the format, ISO 32000-1

/** The extension an archive carries. */
const ZIP_EXTENSION = '.zip'; // config-exempt: file extension of the format, APPNOTE 6.3.10

/**
 * The stem of every suggested name: the source document's name without its extension.
 *
 * Derived from the input's name, which is the one thing the contract says a tool may use a
 * file name for. A user who split `report.pdf` gets `report-1-3.pdf` and `report-4-9.pdf`
 * and can see at a glance what they came from; a fixed `split-1.pdf` collides in the
 * downloads folder on the second attempt.
 *
 * The name never leaves the device: it is a suggestion for a save dialog, and INV-6 keeps
 * it out of logs, errors and analytics by branding rather than by discipline.
 */
function stemOf(sourceName: string): string {
  const withoutExtension = sourceName.toLowerCase().endsWith(PDF_EXTENSION)
    ? sourceName.slice(0, -PDF_EXTENSION.length)
    : sourceName;
  const trimmed = withoutExtension.trim();
  return trimmed.length > 0 ? trimmed : 'document';
}

/**
 * What to call one piece.
 *
 * The label comes from the plan: a page range for the range and interval modes, a bookmark
 * title where there is a usable one. Two pieces can still suggest the same name — two
 * chapters called "Notes" — so the ordinal is always present. Padded, so that a folder of
 * twelve pieces sorts 01, 02, … 12 rather than 1, 10, 11, 12, 2.
 */
function pieceName(stem: string, piece: SplitPiece, ordinal: number, total: number): string {
  const width = String(total).length;
  return `${stem}-${String(ordinal).padStart(width, '0')}-${piece.label}${PDF_EXTENSION}`;
}

/**
 * Split PDF.
 *
 * The body is three phases and no branching on mode: resolve the options and the document
 * into a plan, build each piece of the plan, then deliver. Everything that knows the modes
 * apart is in `options.ts` and `bookmarks.ts`.
 */
export const splitPdf: ToolModule<SplitPdfOptions> = defineTool<SplitPdfOptions>({
  id: 'split-pdf',
  run: async (
    input: ToolInput,
    options: SplitPdfOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const sources = input.documents;

    // Exactly one document. The interface cannot produce anything else — intake on this
    // route replaces the selection rather than adding to it — but the server-side
    // equivalent and the programmatic interface can (FR-601), and `invalid_input` is an
    // answer those callers can act on where `internal_error` is not. Note the contrast with
    // merge, which accepts any number and treats one as a copy: there is no sensible
    // reading of "split these two documents" into a single operation, because the page
    // numbers the user typed would refer to two different documents.
    if (sources.length !== 1) {
      throw new ToolErrorException(
        createError('InvalidInput', { expectation: 'file-selection' }),
      );
    }

    // `sources[0]` is `InputDocument | undefined` under `noUncheckedIndexedAccess`, and the
    // length is already established — handled rather than asserted away.
    const source = sources[0];
    if (source === undefined) {
      throw new ToolErrorException(
        createError('InvalidInput', { expectation: 'file-selection' }),
      );
    }

    // Formats are established by content inspection before a tool is called (FR-220), so
    // this is a contract check rather than a sniff: the tool does not re-inspect, it
    // refuses to proceed on a claim it cannot honour.
    if (!ACCEPTED_FORMATS.includes(source.format)) {
      throw new ToolErrorException(
        createError('UnsupportedFormat', {
          detected: source.format,
          accepted: ACCEPTED_FORMATS,
        }),
      );
    }

    // Indeterminate, and this is the first place split's progress differs from merge's.
    // Merge reports `0 of 10` before it starts, because it knows the total. Split cannot
    // know how many pieces there will be until the document has been parsed, in any of the
    // three modes, so saying so is more honest than a determinate report against a total
    // that is about to change (UI-04, and see `ToolProgress`).
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'load' });

    ctx.signal.throwIfAborted();

    // The two load options are the ones merge sets, for the same two reasons, and the
    // reasoning is in `merge-pdf.ts` at length. Briefly: `ignoreEncryption` stays off
    // because parsing an encrypted document's structure produces garbled pages rather than
    // a message telling the user to unlock it (FR-117, UI-10); `throwOnInvalidObject` is
    // turned on, against pdf-lib's default, because recovering from an object it cannot
    // parse turns a truncated file into a finished document with damage in the middle.
    let document: PDFDocument;
    try {
      document = await PDFDocument.load(source.bytes, { throwOnInvalidObject: true });
    } catch (thrown: unknown) {
      // An abort that landed mid-await is not a failure, and `throwIfAborted` above cannot
      // catch one. Checked again before anything is classified.
      ctx.signal.throwIfAborted();
      throw new ToolErrorException(classifyDocumentFailure(thrown, 'load'));
    }

    // Separate from the load, so that an unrecognised failure here is attributed to the
    // page tree rather than to the bytes — a file that is a header and nothing else loads
    // cleanly and fails on this call. See `DocumentPhase` in `errors.ts`.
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
      throw new ToolErrorException(classifyDocumentFailure(thrown, 'page-tree'));
    }

    // Now the total is knowable, and the plan is resolved before a single page is copied.
    // An invalid range, an interval that would produce more pieces than the device can
    // hold, a bookmark mode on a document with no bookmarks: all refused here, having spent
    // one parse rather than a minute of copying.
    const plan = planSplit(options, pageCount, bookmarks);
    if (!plan.ok) {
      throw new ToolErrorException(plan.error);
    }
    const pieces = plan.pieces;

    const stem = stemOf(source.name);
    const produced: OutputDocument[] = [];

    for (const [index, piece] of pieces.entries()) {
      // Cancellation, checked between units of work. A piece is the unit: the user pressed
      // stop, and finishing the one in flight is cheaper than tearing the worker down.
      ctx.signal.throwIfAborted();

      let bytes: Uint8Array;
      try {
        const output = await PDFDocument.create();
        const copied = await output.copyPages(document, [...piece.pageIndices]);
        for (const page of copied) {
          output.addPage(page);
        }
        bytes = await output.save();
        // `output` and `copied` go out of scope here. Only `bytes` is kept, which is the
        // point of serialising inside the loop rather than building every piece first.
      } catch (thrown: unknown) {
        ctx.signal.throwIfAborted();
        // Writing a piece fails for a different reason than reading the source does: by
        // this point the document is well formed and what runs out is room to serialise.
        // `assemble` is where it happened, and REL-03 asks for the stage so the user is
        // told which part of the operation their device could not finish.
        if (thrown instanceof RangeError) {
          throw new ToolErrorException(createError('OutOfMemory', { stage: 'assemble' }));
        }
        throw new ToolErrorException(classifyDocumentFailure(thrown, 'page-tree'));
      }

      produced.push({
        suggestedName: asFileName(pieceName(stem, piece, index + 1, pieces.length)),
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

    const archive = await packArchiveOrRefuse(produced);

    return {
      documents: [
        {
          suggestedName: asFileName(`${stem}${ZIP_EXTENSION}`),
          bytes: archive,
          format: 'zip',
        },
      ],
    };
  },
});
