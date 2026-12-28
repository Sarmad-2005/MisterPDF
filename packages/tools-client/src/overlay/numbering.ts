/**
 * What a stamped page is numbered — FR-108, FR-110.
 *
 * Two tools substitute `{n}` and `{total}` into text they draw, and both answer the same
 * question to do it: given a starting value and a run of pages, what number does this one
 * get. The answer is here once rather than in both, because it is a decision rather than
 * arithmetic and a second copy is a second chance to decide it differently.
 *
 * ## Numbering counts the pages it stamps, not the pages of the document
 *
 * Stamp pages 5 to 12 with a starting value of 1 and page 5 gets "1". The alternative —
 * numbering by position in the document, so page 5 gets "5" — makes a starting value
 * meaningless, since that is exactly what one is for: a document whose first two pages are a
 * cover and a contents page, numbered from 1 at the third.
 *
 * `{total}` follows from the same decision. It is the highest number in the run,
 * `startAt + count - 1`, so starting at 5 over eight pages reads "5 of 12" and the last page
 * reads "12 of 12". `{pages}` is there for anybody who genuinely wants the document's own
 * length, which is a different question and gets a different token.
 *
 * ## There is no clock here
 *
 * `{date}` is passed in, already formatted. `ToolContext` is a progress callback and an
 * abort signal (INV-1), so a tool has no clock and could not format one in the user's
 * language if it had — the interface knows what language they are in and the tool does not.
 * FR-108 therefore expands `{date}` to nothing and FR-110 takes it as an option.
 */

import { createError, type TokenValues, type ToolError } from '@misterpdf/core';

/**
 * The largest and smallest starting value.
 *
 * Not arbitrary at the top: beyond `Number.MAX_SAFE_INTEGER` a count stops being exact, and a
 * value anywhere near this is a caller's bug rather than a document with that many pages. It
 * is checked so that FR-601's callers get `invalid_input` rather than a document stamped with
 * `1e+21`.
 *
 * Negative values are permitted and are not a mistake: a document whose front matter is
 * numbered separately may legitimately want the body to reach 1 part-way through the run.
 */
export const START_BOUNDS = Object.freeze({ min: -1_000_000, max: 1_000_000 }); // config-exempt: the range a page number is exact in, not a setting

/**
 * Refuse a starting value no run can use.
 *
 * `InvalidInput{numeric-value}`, which is what the user can act on: the number they typed is
 * out of range and the correction is to type another (UI-10).
 */
export function checkStartValue(startAt: number): ToolError | undefined {
  if (
    !Number.isSafeInteger(startAt) ||
    startAt < START_BOUNDS.min ||
    startAt > START_BOUNDS.max
  ) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  return undefined;
}

/** One page's position in a run of stamped pages. */
export interface NumberedPage {
  /** The value the first stamped page is given. */
  readonly startAt: number;
  /** How far into the run this page is, counted from zero. */
  readonly index: number;
  /** How many pages the run stamps. */
  readonly count: number;
  /** How many pages the document has, which is a different question. */
  readonly pageCount: number;
  /** The date, already formatted by whoever knows what language the user is in. */
  readonly date: string;
}

/** What the tokens stand for on this page. */
export function tokenValuesFor(page: NumberedPage): TokenValues {
  return {
    n: page.startAt + page.index,
    total: page.startAt + page.count - 1,
    pages: page.pageCount,
    date: page.date,
  };
}
