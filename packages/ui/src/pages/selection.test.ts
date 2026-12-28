/**
 * Choosing pages with a pointing device — FR-103 to FR-106, UI-07.
 *
 * The component this backs cannot be tested — no DOM renderer is installed — so these are
 * the tests of the page selector, not tests beside it. They are written as sequences of
 * presses rather than as single calls, because every defect this module can have is about
 * what the *previous* press left behind: an anchor that did not move, a union that replaced,
 * a toggle that stopped toggling once a range had been drawn.
 */

import { describe, expect, it } from 'vitest';

import {
  NO_PAGES,
  clearPages,
  extendSelection,
  invertPages,
  isPageSelected,
  selectEveryPage,
  togglePage,
  type PageSelection,
} from './selection.js';

/** A ten-page document, which is what every case below is pressing on. */
const PAGES = 10;

/** Press a sequence of pages, each one a plain click. */
function pressing(...pages: readonly number[]): PageSelection {
  return pages.reduce<PageSelection>(
    (selection, page) => togglePage(selection, page, PAGES),
    NO_PAGES,
  );
}

describe('a plain press', () => {
  it('chooses a page that was not chosen', () => {
    expect(pressing(3).pages).toEqual([3]);
  });

  it('un-chooses a page that was', () => {
    expect(pressing(3, 3).pages).toEqual([]);
  });

  it('keeps the selection ascending however it was pressed', () => {
    expect(pressing(7, 2, 5).pages).toEqual([2, 5, 7]);
  });

  it('leaves the other pages alone — it does not replace the selection', () => {
    // The most expensive mis-click in the product, if this ever becomes file-manager
    // semantics: nineteen chosen pages discarded by one press.
    expect(pressing(1, 2, 3, 8).pages).toEqual([1, 2, 3, 8]);
  });

  it('moves the anchor to the pressed page', () => {
    expect(pressing(4).anchor).toBe(4);
  });

  it('moves the anchor even when the press un-chose the page', () => {
    // The anchor records where attention is, not what is selected, so a shift-click after
    // un-choosing page 4 still means "from 4 to here".
    const after = pressing(4, 4);
    expect(after.pages).toEqual([]);
    expect(after.anchor).toBe(4);
  });

  it('ignores a page the document has not got', () => {
    expect(togglePage(NO_PAGES, PAGES, PAGES)).toBe(NO_PAGES);
    expect(togglePage(NO_PAGES, -1, PAGES)).toBe(NO_PAGES);
    expect(togglePage(NO_PAGES, 2.5, PAGES)).toBe(NO_PAGES);
  });

  it('accepts the last page of the document', () => {
    expect(pressing(PAGES - 1).pages).toEqual([9]);
  });
});

describe('a shift-press', () => {
  it('adds every page between the anchor and the pressed page, both ends included', () => {
    const after = extendSelection(pressing(2), 5, PAGES);
    expect(after.pages).toEqual([2, 3, 4, 5]);
  });

  it('works backwards', () => {
    // Nothing on the screen says which end is the anchor, and a user reads a page grid
    // upwards as readily as downwards.
    const after = extendSelection(pressing(7), 3, PAGES);
    expect(after.pages).toEqual([3, 4, 5, 6, 7]);
  });

  it('is a range of one when the anchor is the pressed page', () => {
    const after = extendSelection(pressing(4), 4, PAGES);
    expect(after.pages).toEqual([4]);
  });

  it('adds to the selection rather than becoming it', () => {
    // 1-3 chosen, then a shift-range over 6-8. Under replace semantics the first three are
    // gone with nothing on screen to say so.
    const first = pressing(1, 2, 3, 6);
    const after = extendSelection(first, 8, PAGES);
    expect(after.pages).toEqual([1, 2, 3, 6, 7, 8]);
  });

  it('carries on from the last press, so two shift-presses chain', () => {
    const after = extendSelection(extendSelection(pressing(1), 3, PAGES), 5, PAGES);
    expect(after.pages).toEqual([1, 2, 3, 4, 5]);
    expect(after.anchor).toBe(5);
  });

  it('behaves as a plain press when there is no anchor yet', () => {
    // A fresh selection whose first press happened to be a shift-click. There is no range
    // without two ends, and guessing page 0 as the missing one would light up pages nobody
    // pointed at.
    const after = extendSelection(NO_PAGES, 6, PAGES);
    expect(after.pages).toEqual([6]);
    expect(after.anchor).toBe(6);
  });

  it('behaves as a plain press when the anchor came from select-all', () => {
    const after = extendSelection(invertPages(selectEveryPage(PAGES), PAGES), 6, PAGES);
    expect(after.pages).toEqual([6]);
  });

  it('still toggles afterwards', () => {
    // The press after a range is an ordinary press, which is the regression a "range mode"
    // flag would introduce.
    const range = extendSelection(pressing(2), 5, PAGES);
    expect(togglePage(range, 4, PAGES).pages).toEqual([2, 3, 5]);
  });

  it('ignores a page the document has not got', () => {
    const first = pressing(2);
    expect(extendSelection(first, PAGES, PAGES)).toBe(first);
  });
});

describe('select all, clear and invert', () => {
  it('select-all chooses every page', () => {
    expect(selectEveryPage(4).pages).toEqual([0, 1, 2, 3]);
  });

  it('select-all leaves no anchor, so the next shift-press is a plain press', () => {
    // Inventing the first or last page as the anchor would measure the next range from
    // somewhere the user never pressed.
    expect(selectEveryPage(PAGES).anchor).toBeUndefined();
  });

  it('clear chooses nothing', () => {
    expect(clearPages().pages).toEqual([]);
    expect(clearPages().anchor).toBeUndefined();
  });

  it('invert chooses exactly what was not chosen', () => {
    expect(invertPages(pressing(1, 3), 5).pages).toEqual([0, 2, 4]);
  });

  it('invert of nothing is everything, and of everything is nothing', () => {
    expect(invertPages(NO_PAGES, 3).pages).toEqual([0, 1, 2]);
    expect(invertPages(selectEveryPage(3), 3).pages).toEqual([]);
  });

  it('invert twice returns the original selection', () => {
    const original = pressing(1, 4, 7);
    const twice = invertPages(invertPages(original, PAGES), PAGES);
    expect(twice.pages).toEqual(original.pages);
  });
});

describe('isPageSelected', () => {
  it('answers for a chosen and an unchosen page', () => {
    const selection = pressing(2, 5);
    expect(isPageSelected(selection, 2)).toBe(true);
    expect(isPageSelected(selection, 3)).toBe(false);
  });
});
