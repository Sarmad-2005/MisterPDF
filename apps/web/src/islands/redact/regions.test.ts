/**
 * Redact's island decision — FR-122.
 *
 * The marks the user drew, per page, turned into the regions the tool is given, and the count
 * the result sentence reports.
 */

import { describe, expect, it } from 'vitest';

import { markedPageCount, regionsFrom } from '../RedactPdfTool';

const A = Object.freeze({ leftFraction: 0, bottomFraction: 0, widthFraction: 0.1, heightFraction: 0.1 });
const B = Object.freeze({ leftFraction: 0.5, bottomFraction: 0.5, widthFraction: 0.2, heightFraction: 0.1 });

describe('regionsFrom', () => {
  it('lists every mark with its page, pages ascending, marks in the order drawn', () => {
    const marks = new Map([
      [3, [B]],
      [0, [A, B]],
    ]);
    expect(regionsFrom(marks)).toEqual([
      { pageIndex: 0, box: A },
      { pageIndex: 0, box: B },
      { pageIndex: 3, box: B },
    ]);
  });

  it('gives the tool nothing when nothing is marked, which the button already refuses', () => {
    expect(regionsFrom(new Map())).toEqual([]);
  });
});

describe('markedPageCount', () => {
  it('counts pages with a mark, not marks', () => {
    expect(markedPageCount(new Map([[0, [A, B]], [2, [A]]]))).toBe(2);
  });

  it('does not count a page whose marks were all removed', () => {
    expect(markedPageCount(new Map([[0, []], [2, [A]]]))).toBe(1);
  });
});
