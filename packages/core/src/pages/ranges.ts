/**
 * Page ranges — D-11, FR-102, FR-103, FR-104, FR-106, FR-122.
 *
 * `1-3, 7, 10-12` is the format the routes show, and this is the only thing that reads it.
 * Five tools in FR-100 select pages by range and four of them are not built yet; split and
 * its island were the two that had the parser and the bounds check, in two different
 * packages, producing the same `InvalidInput` kind from two separate pieces of code.
 *
 * ## One parser, two call sites, and the split between them is deliberate
 *
 * Parsing and bounds-checking stay apart even now that both live here, because they can
 * only happen in two different places.
 *
 *   - **Whether the text is a list of ranges** is decided on the main thread, before a
 *     worker exists. A mistyped range is not worth a 166KB engine download (FR-501).
 *   - **Whether those ranges name pages the document has** can only be decided in the
 *     worker, because only it has parsed the document and knows the page count. Reading the
 *     file on the main thread to find out would read it twice and block the main thread
 *     doing it (PR-12).
 *
 * One parser, two call sites, one error kind — so a range that is out of bounds reads
 * identically to one that was never a range at all, and the user gets one message for one
 * mistake however far it got (UI-10).
 *
 * ## Why this is in packages/core
 *
 * It is a leaf and needs no dependency for any of it. The tool cannot own the parser
 * because `SplitPdfOptions` carries `{ from, to }` objects rather than text: options cross
 * a `postMessage` boundary as plain data (DC-06) and serialise to a request body for the
 * server-side equivalent (FR-601), where a caller sends JSON and has no reason to compose
 * prose. The island cannot own the bounds check because it has no page count.
 *
 * ## Nothing is repaired
 *
 * `3-1` is not silently reversed, `0` is not nudged to `1`, and a range past the end of the
 * document is not clamped to it. A tool that guesses what someone meant and acts on it is
 * how a user ends up with the wrong pages and no idea why. A user who typed 50 expected
 * fifty pages, and handing back ten with no word said is a wrong answer dressed as a right
 * one (UI-10).
 */

/**
 * One range of pages, as the user counts them: from 1, both ends included.
 *
 * One-based because that is what is printed on the page and what a user types, and
 * converting at the boundary is cheaper than every caller remembering which convention this
 * end speaks. `1-3` is three pages, not two: a range tool whose ranges exclude their last
 * page is a tool people stop trusting on the first use.
 */
export interface PageRange {
  readonly from: number;
  readonly to: number;
}

/** A single number, or two separated by a hyphen or an en dash. */
const ENTRY = /^(\d+)(?:\s*[-\u2013]\s*(\d+))?$/;

/** A whole number of at least one. Anything else is a misconfiguration or a typo. */
function isPageNumber(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

/**
 * Parse a page-range list.
 *
 * `undefined` when the text is not a list of ranges, which the caller renders as
 * `InvalidInput` with the `page-range` expectation.
 *
 * Commas between entries, a hyphen inside one, whitespace anywhere, and a single number as
 * a range of one. The en dash is accepted alongside the hyphen because a range copied out
 * of a word processor has one and the user cannot see the difference.
 *
 * Bounds are not checked against anything here, because there is nothing to check against
 * yet — see `rangeWithin`. What is checked is that each entry is a whole number of at least
 * one and that a range does not run backwards, both of which are properties of the text.
 */
export function parsePageRanges(text: string): readonly PageRange[] | undefined {
  const entries = text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) return undefined;

  const ranges: PageRange[] = [];
  for (const entry of entries) {
    const match = ENTRY.exec(entry);
    if (match === null) return undefined;

    const from = Number(match[1]);
    // A bare number is a range of one. `1` and `1-1` mean the same thing and produce the
    // same file.
    const to = match[2] === undefined ? from : Number(match[2]);

    // `\d+` admits arbitrarily long digit strings, so a paste of forty digits parses to
    // something past `Number.MAX_SAFE_INTEGER` and would compare as a plausible number.
    if (!isPageNumber(from) || !isPageNumber(to)) return undefined;
    if (to < from) return undefined;

    ranges.push({ from, to });
  }

  return ranges;
}

/**
 * Does this range name pages the document has?
 *
 * The second half of the check, and the half only a worker can make. `to` is compared
 * against the page count rather than clamped to it, for the reason in this file's heading.
 */
export function rangeWithin(range: PageRange, pageCount: number): boolean {
  return (
    isPageNumber(range.from) &&
    isPageNumber(range.to) &&
    range.from <= range.to &&
    range.to <= pageCount
  );
}

/**
 * The pages of a range, as **zero-based** indices.
 *
 * Named for what it returns rather than for what it does, which is a deviation from the
 * `expandRange` that `docs/duplication-report.md` sketched and the one place in this file
 * worth deviating: every caller feeds the result to a page-tree API that counts from zero,
 * every user counts from one, and a function called `expandRange` gives a reader no way to
 * tell which convention came out of it. The conversion happens here, once.
 */
export function pageIndicesOf(range: PageRange): readonly number[] {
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
 * depending on which language the user had selected that day. The same argument
 * `derivedName` makes about its separator.
 */
export function rangeLabel(range: PageRange): string {
  return range.from === range.to ? String(range.from) : `${range.from}-${range.to}`;
}
