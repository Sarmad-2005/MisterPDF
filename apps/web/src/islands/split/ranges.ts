/**
 * Turning what somebody typed into page ranges — FR-102, UI-10.
 *
 * `1-3, 7, 10-12` is the format the route's copy shows, and this is the only thing that
 * reads it. It lives in `apps/web` because the tool does not take text: `SplitPdfOptions`
 * carries `{ from, to }` objects, which cross the worker boundary as plain data (DC-06) and
 * serialise to a request body for the server-side equivalent (FR-601). A tool that parsed a
 * human-typed string would put the same parser behind the programmatic interface, where a
 * caller sends JSON and has no reason to compose prose.
 *
 * ## Parsing here, validating in the tool
 *
 * This decides whether the *text* is a list of ranges. Whether those ranges name pages the
 * document has is decided in `planSplit`, which knows the page count. Two checks, in two
 * packages, producing the same `InvalidInput` kind — and that split is a finding rather than
 * a design: see `docs/duplication-report.md`. It is drawn where it is because the page count
 * is not known on the main thread, and loading the document here to find out would read the
 * file twice and block the main thread doing it (PR-12).
 *
 * ## What is accepted
 *
 * Commas between entries, a hyphen inside one, whitespace anywhere, and a single number as a
 * range of one. The en dash is accepted alongside the hyphen because a range copied out of a
 * word processor has one and the user cannot see the difference.
 *
 * Nothing is repaired. `3-1` is not silently reversed and `0` is not nudged to `1`: a tool
 * that guesses what someone meant and acts on it is how a user ends up with the wrong pages
 * and no idea why (UI-10).
 */

import type { PageRange } from '@misterpdf/tools-client';

/** A single number, or two separated by a hyphen or an en dash. */
const ENTRY = /^(\d+)(?:\s*[-\u2013]\s*(\d+))?$/;

/**
 * Parse a page-range list.
 *
 * `undefined` when the text is not a list of ranges, which the caller renders as
 * `InvalidInput` with the `page-range` expectation — the same kind the tool produces for a
 * range that is out of bounds, so the user gets one message for one mistake however far it
 * got.
 *
 * Bounds are not checked against anything here, because there is nothing to check against
 * yet. What is checked is that each entry is a whole number of at least one and that a range
 * does not run backwards, both of which are properties of the text.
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
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return undefined;
    if (from < 1 || to < from) return undefined;

    ranges.push({ from, to });
  }

  return ranges;
}
