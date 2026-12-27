/**
 * The page-range parser — FR-102, UI-10.
 *
 * What someone types is the one untrusted string in a tool that otherwise takes numbers, so
 * the interesting cases are all refusals. Nothing here is repaired: the assertions below are
 * as much about what the parser declines to guess as about what it reads.
 */

import { describe, expect, it } from 'vitest';

import { parsePageRanges } from './ranges.js';

describe('reading a page-range list', () => {
  it('reads a single page as a range of one', () => {
    expect(parsePageRanges('7')).toEqual([{ from: 7, to: 7 }]);
  });

  it('reads a range', () => {
    expect(parsePageRanges('2-5')).toEqual([{ from: 2, to: 5 }]);
  });

  it('reads the list the route shows as an example', () => {
    // The copy in the catalogue says "For example: 1-3, 7, 10-12". If that does not parse,
    // the instruction is worse than none.
    expect(parsePageRanges('1-3, 7, 10-12')).toEqual([
      { from: 1, to: 3 },
      { from: 7, to: 7 },
      { from: 10, to: 12 },
    ]);
  });

  it.each([
    ['1-3,7', 'no spaces'],
    ['  1 - 3 ,  7  ', 'spaces everywhere'],
    ['1-3, 7,', 'a trailing comma'],
    [',1-3, 7', 'a leading comma'],
    ['1-3,,7', 'a doubled comma'],
  ])('reads %j, which has %s', (text) => {
    expect(parsePageRanges(text)).toEqual([
      { from: 1, to: 3 },
      { from: 7, to: 7 },
    ]);
  });

  it('accepts an en dash, which a word processor substitutes silently', () => {
    // The user cannot see the difference, so neither should this.
    expect(parsePageRanges('2\u20135')).toEqual([{ from: 2, to: 5 }]);
  });

  it('keeps the order given, and allows an overlap', () => {
    // Both are the user's own arrangement; deciding otherwise is deciding on their behalf.
    expect(parsePageRanges('5-6, 1-3, 2-4')).toEqual([
      { from: 5, to: 6 },
      { from: 1, to: 3 },
      { from: 2, to: 4 },
    ]);
  });

  it.each([
    ['', 'nothing'],
    ['   ', 'whitespace'],
    [',', 'a comma and nothing else'],
    ['abc', 'words'],
    ['1-', 'a range with no end'],
    ['-3', 'a range with no start'],
    ['1--3', 'a doubled dash'],
    ['1-3-5', 'three bounds'],
    ['1.5-3', 'a fraction'],
    ['1e3', 'exponent notation'],
    ['0', 'page zero'],
    ['0-3', 'a range starting at zero'],
    ['3-1', 'a range that runs backwards'],
    ['-1', 'a negative page'],
    ['+2', 'a signed page'],
    ['1 3', 'two numbers with no comma'],
    ['99999999999999999999', 'more digits than a number can hold'],
  ])('refuses %j, which is %s', (text) => {
    // Nothing is repaired. `3-1` is not reversed and `0` is not nudged to `1`: a tool that
    // guesses what someone meant is how a user ends up with the wrong pages and no idea why.
    expect(parsePageRanges(text)).toBeUndefined();
  });

  it('refuses the whole list when one entry is wrong', () => {
    // Partial acceptance would mean splitting into fewer files than were asked for, with
    // nothing said about which entry was dropped.
    expect(parsePageRanges('1-3, oops, 7')).toBeUndefined();
  });
});
