/**
 * The page-selection set operations — FR-103, FR-104, FR-105, FR-106.
 *
 * Four tools read these, and three of the four delete or rearrange somebody's pages on the
 * strength of them. So the cases below are weighted towards the answers that are *wrong but
 * plausible* — a selection that was clamped instead of refused, a complement that is off by
 * one at either end, an order that passes a range check and is not a permutation — rather
 * than towards the arithmetic, which is hard to get wrong and easy to read.
 */

import { describe, expect, it } from 'vitest';

import {
  allPages,
  complementOf,
  isEmptySelection,
  isPageOrder,
  normalisedPages,
  pagesWithin,
} from './selection.js';

describe('normalisedPages', () => {
  it('sorts ascending, because output comes out in document order', () => {
    expect(normalisedPages([5, 2, 9])).toEqual([2, 5, 9]);
  });

  it('removes repeats, because a selection is a set', () => {
    // Two overlapping ranges from a programmatic caller (FR-601) produce exactly this.
    expect(normalisedPages([3, 1, 3, 1])).toEqual([1, 3]);
  });

  it('leaves an already-normalised selection alone', () => {
    expect(normalisedPages([0, 1, 2])).toEqual([0, 1, 2]);
  });

  it('is empty for an empty selection', () => {
    expect(normalisedPages([])).toEqual([]);
  });

  it('does not mutate its argument', () => {
    const original = [5, 2, 9];
    normalisedPages(original);
    expect(original).toEqual([5, 2, 9]);
  });
});

describe('pagesWithin', () => {
  it('accepts a selection naming pages the document has', () => {
    expect(pagesWithin([0, 4, 9], 10)).toBe(true);
  });

  it('accepts the last page, which is pageCount - 1', () => {
    // The off-by-one that would reject the last page of every document.
    expect(pagesWithin([9], 10)).toBe(true);
  });

  it('refuses the page one past the end', () => {
    expect(pagesWithin([10], 10)).toBe(false);
  });

  it('refuses a negative index', () => {
    expect(pagesWithin([-1], 10)).toBe(false);
  });

  it('refuses a fraction', () => {
    // `'3.5'` from a JSON body parses to a number and is not a page.
    expect(pagesWithin([3.5], 10)).toBe(false);
  });

  it('refuses a value past the safe integer range', () => {
    expect(pagesWithin([Number.MAX_SAFE_INTEGER + 2], 10)).toBe(false);
  });

  it('refuses NaN and Infinity', () => {
    expect(pagesWithin([Number.NaN], 10)).toBe(false);
    expect(pagesWithin([Number.POSITIVE_INFINITY], 10)).toBe(false);
  });

  it('refuses the whole selection when one page of it is out of bounds', () => {
    expect(pagesWithin([0, 1, 99], 10)).toBe(false);
  });

  it('holds for an empty selection, which is a different mistake', () => {
    expect(pagesWithin([], 10)).toBe(true);
    expect(isEmptySelection([])).toBe(true);
    expect(isEmptySelection([0])).toBe(false);
  });

  it('refuses everything against a document of no pages', () => {
    expect(pagesWithin([0], 0)).toBe(false);
  });
});

describe('complementOf', () => {
  it('returns the pages a selection left out, ascending', () => {
    expect(complementOf([1, 3], 5)).toEqual([0, 2, 4]);
  });

  it('keeps the first page when the selection starts at the second', () => {
    // Both ends, because a complement built with the wrong comparison loses one of them.
    expect(complementOf([1, 2, 3, 4], 5)).toEqual([0]);
    expect(complementOf([0, 1, 2, 3], 5)).toEqual([4]);
  });

  it('is the whole document for an empty selection', () => {
    expect(complementOf([], 3)).toEqual([0, 1, 2]);
  });

  it('is empty when every page is selected', () => {
    // Remove pages reads this as "the user asked to delete the whole document", which it
    // refuses — the emptiness is the signal, so it has to be exactly empty.
    expect(complementOf([0, 1, 2], 3)).toEqual([]);
  });

  it('ignores a repeat and an out-of-range page rather than miscounting', () => {
    // Not a licence to pass either: `pagesWithin` is what refuses them. This says the
    // complement is still the complement if one slips through, instead of shifting.
    expect(complementOf([1, 1, 99], 4)).toEqual([0, 2, 3]);
  });

  it('is empty for a document of no pages', () => {
    expect(complementOf([], 0)).toEqual([]);
  });
});

describe('allPages', () => {
  it('names every page of the document, counting from zero', () => {
    expect(allPages(4)).toEqual([0, 1, 2, 3]);
  });

  it('is empty for a document of no pages', () => {
    expect(allPages(0)).toEqual([]);
  });
});

describe('isPageOrder', () => {
  it('accepts a rearrangement of the whole document', () => {
    expect(isPageOrder([2, 0, 1], 3)).toBe(true);
  });

  it('accepts the order the document is already in', () => {
    // A copy of itself, for the reason merge accepts one document.
    expect(isPageOrder([0, 1, 2], 3)).toBe(true);
  });

  it('refuses an order that drops a page', () => {
    expect(isPageOrder([0, 1], 3)).toBe(false);
  });

  it('refuses an order that repeats a page', () => {
    // This is the case a range check alone lets through: in bounds, right length, and it
    // silently duplicates page 0 while losing page 2.
    expect(pagesWithin([0, 0, 1], 3)).toBe(true);
    expect(isPageOrder([0, 0, 1], 3)).toBe(false);
  });

  it('refuses an order naming a page the document has not got', () => {
    expect(isPageOrder([0, 1, 3], 3)).toBe(false);
  });

  it('refuses an order longer than the document', () => {
    expect(isPageOrder([0, 1, 2, 2], 3)).toBe(false);
  });

  it('accepts the empty order for a document of no pages', () => {
    expect(isPageOrder([], 0)).toBe(true);
  });

  it('refuses an empty order for a document that has pages', () => {
    expect(isPageOrder([], 3)).toBe(false);
  });
});
