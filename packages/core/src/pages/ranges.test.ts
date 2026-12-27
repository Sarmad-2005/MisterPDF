/**
 * Page ranges — D-11, FR-102, UI-10.
 *
 * These were two test files in two packages: the parser's in `apps/web`, the bounds
 * check's inside Split PDF's suite. They are one file because they are one decision split
 * across two threads, and the thing most worth asserting is that the two halves agree on
 * what a range is.
 */

import { describe, expect, it } from 'vitest';

import { pageIndicesOf, parsePageRanges, rangeLabel, rangeWithin } from './ranges.js';

describe('parsePageRanges', () => {
  it('reads a list of ranges and single pages', () => {
    expect(parsePageRanges('1-3, 7, 10-12')).toEqual([
      { from: 1, to: 3 },
      { from: 7, to: 7 },
      { from: 10, to: 12 },
    ]);
  });

  it('reads a bare number as a range of one', () => {
    expect(parsePageRanges('4')).toEqual([{ from: 4, to: 4 }]);
    expect(parsePageRanges('4-4')).toEqual([{ from: 4, to: 4 }]);
  });

  it('tolerates whitespace anywhere', () => {
    expect(parsePageRanges('  1 - 3 ,   7  ')).toEqual([
      { from: 1, to: 3 },
      { from: 7, to: 7 },
    ]);
  });

  it('accepts an en dash, which is what a word processor pastes', () => {
    expect(parsePageRanges('1\u20133')).toEqual([{ from: 1, to: 3 }]);
  });

  it.each([
    ['', 'nothing typed'],
    ['   ', 'whitespace only'],
    [',', 'separators only'],
    ['abc', 'not a number'],
    ['1-', 'an unfinished range'],
    ['-3', 'a range with no start'],
    ['1..3', 'the wrong separator'],
    ['3-1', 'a range that runs backwards'],
    ['0', 'page zero'],
    ['0-3', 'a range starting at zero'],
    ['1-3, abc', 'one bad entry among good ones'],
    ['1e3', 'scientific notation'],
    ['-1', 'a negative page'],
    ['99999999999999999999', 'more digits than a number can hold'],
  ])('refuses %j — %s', (text) => {
    expect(parsePageRanges(text)).toBeUndefined();
  });

  it('refuses rather than repairing', () => {
    // `3-1` is not reversed and `0` is not nudged to `1`. A tool that guesses what someone
    // meant and acts on it is how a user ends up with the wrong pages and no idea why.
    expect(parsePageRanges('3-1')).toBeUndefined();
    expect(parsePageRanges('0-2')).toBeUndefined();
  });

  it('keeps the order given, and allows overlaps', () => {
    // Both deliberate: the ranges are the user's own arrangement, and pulling the same
    // appendix into two extracts is a thing people do.
    expect(parsePageRanges('7, 1-3, 2-4')).toEqual([
      { from: 7, to: 7 },
      { from: 1, to: 3 },
      { from: 2, to: 4 },
    ]);
  });
});

describe('rangeWithin', () => {
  it('accepts a range the document has', () => {
    expect(rangeWithin({ from: 1, to: 10 }, 10)).toBe(true);
    expect(rangeWithin({ from: 10, to: 10 }, 10)).toBe(true);
  });

  it('refuses a range past the end rather than clamping it', () => {
    // A user who typed 50 expected fifty pages. Handing back ten with no word said is a
    // wrong answer dressed as a right one (UI-10).
    expect(rangeWithin({ from: 1, to: 50 }, 10)).toBe(false);
  });

  it('refuses a range that runs backwards or starts before page one', () => {
    expect(rangeWithin({ from: 3, to: 1 }, 10)).toBe(false);
    expect(rangeWithin({ from: 0, to: 3 }, 10)).toBe(false);
  });

  it('refuses a non-integer page', () => {
    // Not reachable through the parser, and reachable from FR-601, where the range arrives
    // as JSON and `1.5` is a number.
    expect(rangeWithin({ from: 1, to: 2.5 }, 10)).toBe(false);
    expect(rangeWithin({ from: Number.NaN, to: 2 }, 10)).toBe(false);
  });

  it('refuses everything on a document with no pages', () => {
    expect(rangeWithin({ from: 1, to: 1 }, 0)).toBe(false);
  });

  it('accepts everything the parser produces, given a document large enough', () => {
    // The two halves agreeing, which is the point of them being one module. A range the
    // parser accepts and the bounds check rejects on an unbounded document would be a
    // range that can never be used.
    for (const range of parsePageRanges('1-3, 7, 10-12') ?? []) {
      expect(rangeWithin(range, 1_000), JSON.stringify(range)).toBe(true);
    }
  });
});

describe('pageIndicesOf', () => {
  it('converts one-based inclusive pages to zero-based indices', () => {
    expect(pageIndicesOf({ from: 1, to: 3 })).toEqual([0, 1, 2]);
    expect(pageIndicesOf({ from: 4, to: 4 })).toEqual([3]);
  });

  it('includes the last page, because a range includes both ends', () => {
    // `1-3` is three pages, not two. A range tool whose ranges exclude their last page is
    // a tool people stop trusting on the first use.
    expect(pageIndicesOf({ from: 1, to: 3 })).toHaveLength(3);
  });

  it('gives nothing for a range that runs backwards', () => {
    // Refused earlier by both `parsePageRanges` and `rangeWithin`; it does not invent pages
    // if it is ever reached anyway.
    expect(pageIndicesOf({ from: 3, to: 1 })).toEqual([]);
  });
});

describe('rangeLabel', () => {
  it('writes one page as a number and several as a span', () => {
    expect(rangeLabel({ from: 4, to: 4 })).toBe('4');
    expect(rangeLabel({ from: 4, to: 9 })).toBe('4-9');
  });

  it('is not localised', () => {
    // It is part of a file name. A name that changes with the interface language sorts
    // differently depending on which language the user had selected that day.
    expect(rangeLabel({ from: 10, to: 12 })).toBe('10-12');
  });
});
