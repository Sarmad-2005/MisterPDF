/**
 * What Split PDF is asked to do, and whether it can — FR-102, INV-1, UI-10.
 *
 * Three modes, because FR-102 names three: by page range, by fixed interval, at
 * bookmarks. They are a discriminated union rather than one shape with optional fields,
 * so that a mode cannot be chosen without the thing it needs — `mode: 'interval'` with no
 * interval does not compile, where `interval?: number` would compile and fail on a
 * visitor's phone.
 *
 * ## Why validation lives beside the options and not in the tool body
 *
 * Deciding what to produce is the whole of what distinguishes split from merge, and it is
 * decided entirely from the options and the page count. Keeping it here means the decision
 * can be tested as a function of two numbers rather than by splitting documents, and it
 * means the tool body is a loop over a plan rather than a loop with the plan inlined.
 *
 * ## Options are plain data
 *
 * `PlainOptions` in `packages/core` rejects anything else, and three requirements converge
 * on it: these cross a `postMessage` boundary (DC-06), they must serialise to a request
 * body for the server-side equivalent (FR-601), and a tool that cannot be handed a
 * function cannot acquire a second channel out. Every field below is a number, a string
 * literal or an array of objects of numbers.
 *
 * > FR-102, FR-601, DC-06, UI-10, HW-02
 */

import { createError, type ToolError } from '@misterpdf/core';

import type { Bookmark } from './bookmarks.js';

/**
 * One range of pages, as the user counts them: from 1, both ends included.
 *
 * One-based because that is what is printed on the page and what a user types, and
 * converting at the boundary is cheaper than every caller remembering which convention
 * this end speaks. `1-3` is three pages, not two: a range tool whose ranges exclude their
 * last page is a tool people stop trusting on the first use.
 */
export interface PageRange {
  readonly from: number;
  readonly to: number;
}

/**
 * How the results come back — UI-05.
 *
 * An option rather than a delivery decision, because it changes what the tool *returns*:
 * `files` produces one document per piece, `archive` produces exactly one. A tool whose
 * output count depends on its options is the thing split has that merge does not, and
 * hiding that in the interface layer would mean the programmatic interface (FR-601) could
 * not ask for an archive at all.
 */
export type SplitDelivery = 'files' | 'archive';

/** What every mode needs, whichever mode it is. */
interface SplitCommon {
  readonly delivery: SplitDelivery;
  /**
   * The most documents this run may produce.
   *
   * A required parameter with no default, for the same reason the bridge's deadlines are:
   * a default here would be a hardcoded limit, DC-09 requires limits to change without a
   * redeployment, and `packages/tools-client` cannot read configuration. The number comes
   * from `packages/config` by way of `apps/web`, and it is in `.env.example`.
   */
  readonly maxDocuments: number;
}

/**
 * How to divide the document.
 *
 * `bookmarks` carries nothing of its own: the cut points are in the document, which is
 * why it is the one mode whose output count cannot be known before the file is parsed.
 */
export type SplitPdfOptions =
  | (SplitCommon & { readonly mode: 'ranges'; readonly ranges: readonly PageRange[] })
  | (SplitCommon & { readonly mode: 'interval'; readonly pagesPerFile: number })
  | (SplitCommon & { readonly mode: 'bookmarks' });

/**
 * One output document, as a list of zero-based page indices.
 *
 * Resolved down to indices before any page is touched, so the tool body never reasons
 * about modes. `label` is what distinguishes this piece in a file name — a range, an
 * ordinal, a bookmark title — and it is a suggestion for a save dialog and nothing else.
 */
export interface SplitPiece {
  readonly pageIndices: readonly number[];
  readonly label: string;
}

/** A whole number of at least one. Anything else is a misconfiguration or a typo. */
function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

/**
 * A range that names pages the document has.
 *
 * `to` is checked against the page count, so a range of 1-50 over a 10-page file is
 * refused rather than quietly clamped. Clamping is the tempting behaviour and the wrong
 * one: a user who typed 50 expected fifty pages, and silently handing back ten with no
 * word said is a wrong answer dressed as a right one (UI-10).
 */
function rangeIsValid(range: PageRange, pageCount: number): boolean {
  return (
    isCount(range.from) &&
    isCount(range.to) &&
    range.from <= range.to &&
    range.to <= pageCount
  );
}

/** Zero-based indices for a one-based inclusive range. */
function indicesOf(range: PageRange): readonly number[] {
  const indices: number[] = [];
  for (let page = range.from; page <= range.to; page += 1) {
    indices.push(page - 1);
  }
  return indices;
}

/**
 * How a range reads in a file name: `4` for one page, `4-9` for several.
 *
 * Not localised, and deliberately so. This is part of a suggested file name rather than
 * prose a visitor reads, so it does not belong in the catalogue (UI-11) — and a name that
 * changes with the interface language is a name that sorts differently in a folder
 * depending on which language the user had selected that day.
 */
function rangeLabel(range: PageRange): string {
  return range.from === range.to ? String(range.from) : `${range.from}-${range.to}`;
}

/**
 * The longest a bookmark-derived label may be.
 *
 * Not a tunable limit and not configuration: filesystems cap a path component at 255 bytes
 * and a suggested name has a stem, a separator and an extension around this. Short enough
 * to leave room, long enough to tell two chapters apart.
 */
const MAX_LABEL_LENGTH = 48; // config-exempt: filename length, bounded by POSIX NAME_MAX

/**
 * A bookmark title, reduced to something safe to put in a file name — INV-6, SEC-11.
 *
 * ## Why a bookmark title may appear here at all
 *
 * A bookmark title is document metadata, and INV-6 keeps document metadata out of logs,
 * error reports and analytics. A suggested output name is none of those: it is a string
 * handed to the user's own save dialog on their own device, exactly as the *input* file
 * name already is. Nothing here is transmitted, and `FileName` is branded precisely so
 * that a value of this kind cannot be passed where an ordinary string is taken — a log
 * call or an error detail. The brand is what makes this safe rather than a promise in a
 * comment, and `split-pdf.test.ts` asserts a title never reaches a refusal.
 *
 * It is a judgement rather than an obvious call, and it is recorded as one. The
 * alternative — numbering the pieces and discarding the titles — is safer by one
 * unreachable path and loses the entire point of splitting at bookmarks, which is
 * recognising the chapter in a downloads folder.
 *
 * ## What is stripped
 *
 * Path separators, the Windows-reserved characters, control characters and leading dots,
 * because a suggested name that contains one is a name a browser rewrites or a filesystem
 * refuses. Everything else is kept, including non-Latin scripts: UI-11 makes Urdu a
 * first-class language and a sanitiser that keeps only ASCII would reduce an Urdu chapter
 * title to nothing.
 */
function fileLabel(title: string): string {
  const cleaned = [...title]
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is being removed
    .filter((character) => !/[\u0000-\u001f\u007f<>:"/\\|?*]/.test(character))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  return cleaned.slice(0, MAX_LABEL_LENGTH).trim();
}

/**
 * Why a plan was refused.
 *
 * A `ToolError`, returned rather than thrown, so that the caller decides and so that it
 * can be asserted on directly. The same choice `classifyDocumentFailure` makes, for the
 * same reason.
 */
export type SplitPlan =
  | { readonly ok: true; readonly pieces: readonly SplitPiece[] }
  | { readonly ok: false; readonly error: ToolError };

/**
 * Which input a refusal is about.
 *
 * Attributed to what the person actually controls, which differs by mode and is the only
 * attribution that makes the rendered message true. In `ranges` the list is theirs, so a
 * refusal names the page range. In `interval` the number is theirs. In `bookmarks`
 * neither is: the cut points come out of the document, so a refusal names the page
 * selection, which is the nearest thing the closed taxonomy has to "this document has not
 * got the structure that mode needs".
 *
 * That gap is worth stating rather than papering over. `InvalidInput` renders as "The page
 * selection you entered isn't valid", and in the bookmark case the user entered nothing.
 * The interface compensates by explaining what bookmarks are before the mode is chosen;
 * the honest fix is a taxonomy conversation, not a local addition (see `ErrorKind`).
 */
function expectationFor(mode: SplitPdfOptions['mode']): 'page-range' | 'numeric-value' | 'page-selection' {
  switch (mode) {
    case 'ranges':
      return 'page-range';
    case 'interval':
      return 'numeric-value';
    case 'bookmarks':
      return 'page-selection';
  }
}

/** A refusal attributed to the mode's own input. */
function refuse(mode: SplitPdfOptions['mode']): SplitPlan {
  return {
    ok: false,
    error: createError('InvalidInput', { expectation: expectationFor(mode) }),
  };
}

/**
 * Work out what to produce.
 *
 * `bookmarks` are passed in rather than read here: the outline lives in the document and
 * this file does not open documents. One-based start pages, ascending, already
 * deduplicated — see `bookmarks.ts`, which is where that work is.
 *
 * The page count is the other half of every decision, and it is also why this cannot run
 * before the file is parsed. Merge knows how many documents it will produce before it
 * reads a byte; split does not know, in any mode, which is the difference that shows up
 * in the progress reports.
 */
export function planSplit(
  options: SplitPdfOptions,
  pageCount: number,
  bookmarks: readonly Bookmark[],
): SplitPlan {
  if (!isCount(options.maxDocuments)) return refuse(options.mode);
  // A document with no pages has nothing to divide. pdf-lib will load one — a valid PDF
  // may legitimately have an empty page tree — so this is reached rather than theoretical.
  if (!isCount(pageCount)) return refuse(options.mode);

  const pieces = piecesFor(options, pageCount, bookmarks);
  if (pieces === undefined) return refuse(options.mode);
  if (pieces.length === 0) return refuse(options.mode);
  // A piece with no pages is a file a user would download and find empty. Nothing above
  // can produce one while bookmark starts are ascending and within the document, which is
  // exactly why it is checked here rather than assumed there.
  if (pieces.some((piece) => piece.pageIndices.length === 0)) return refuse(options.mode);
  // HW-02: every piece is built and held before any is handed back, so the count is the
  // figure that decides whether a phone survives the run. Refused before the first page is
  // copied, because refusing after is a minute of work thrown away.
  if (pieces.length > options.maxDocuments) return refuse(options.mode);

  return { ok: true, pieces };
}

/** The pieces for one mode, or `undefined` if the options do not describe any. */
function piecesFor(
  options: SplitPdfOptions,
  pageCount: number,
  bookmarks: readonly Bookmark[],
): readonly SplitPiece[] | undefined {
  switch (options.mode) {
    case 'ranges': {
      if (options.ranges.length === 0) return undefined;
      // Every range is checked before any is expanded. One bad range refuses the whole
      // request rather than producing most of what was asked for: a user who gets four
      // files out of five ranges has to work out which one is missing.
      for (const range of options.ranges) {
        if (!rangeIsValid(range, pageCount)) return undefined;
      }
      // Order is the order given, and overlaps are allowed. Both are deliberate: the
      // ranges are the user's own arrangement, the same way the order of the input is for
      // merge, and pulling the same appendix into two extracts is a thing people do.
      return options.ranges.map((range) => ({
        pageIndices: indicesOf(range),
        label: rangeLabel(range),
      }));
    }

    case 'interval': {
      if (!isCount(options.pagesPerFile)) return undefined;
      const pieces: SplitPiece[] = [];
      for (let start = 1; start <= pageCount; start += options.pagesPerFile) {
        // The last piece holds the remainder, which is what the interface promises. An
        // interval larger than the document gives one piece of the whole document — not an
        // error, the same way merging one file is not.
        const end = Math.min(start + options.pagesPerFile - 1, pageCount);
        pieces.push({ pageIndices: indicesOf({ from: start, to: end }), label: rangeLabel({ from: start, to: end }) });
      }
      return pieces;
    }

    case 'bookmarks': {
      // No bookmarks, nothing to cut at. Refused rather than falling back to some other
      // division: a tool that silently does something else is worse than one that says it
      // cannot do this (UI-10).
      if (bookmarks.length === 0) return undefined;

      // A bookmark that does not start at page 1 leaves pages in front of it — a title
      // page, a table of contents. They become a leading piece rather than being dropped,
      // because dropping pages nobody mentioned is the one outcome a split tool must never
      // produce. The leading piece has no title of its own, so it is labelled by its pages.
      const cuts: { readonly startPage: number; readonly title: string }[] =
        bookmarks[0]?.startPage === 1 ? [...bookmarks] : [{ startPage: 1, title: '' }, ...bookmarks];

      return cuts.map((cut, index) => {
        const next = cuts[index + 1];
        const end = next === undefined ? pageCount : next.startPage - 1;
        const range = { from: cut.startPage, to: end };
        const titled = fileLabel(cut.title);
        return {
          pageIndices: indicesOf(range),
          // The title where there is a usable one, the pages where there is not. A chapter
          // called "Appendix B" is what the user is looking for in their downloads folder;
          // `document-3.pdf` makes them open all of them.
          label: titled.length > 0 ? titled : rangeLabel(range),
        };
      });
    }
  }
}
