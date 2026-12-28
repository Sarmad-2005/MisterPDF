/**
 * Choosing pages with a pointing device — FR-103, FR-104, FR-105, FR-106, UI-07.
 *
 * The set operations are in `packages/core/src/pages/selection.ts`, because a tool needs
 * them too and INV-1 does not let a tool reach into this package. What is here is the part
 * `packages/core` has never heard of: an anchor, a shift-click, and the question of what
 * either should do to a selection that already exists.
 *
 * ## Why a module and not a `useState` in the component
 *
 * Because this project installs no DOM renderer, so a component is the one thing in the
 * system that cannot be tested. The same argument D-7 made about the run lifecycle: the
 * decisions come out into a plain function, the component becomes a thin shell over it, and
 * the part that can be got wrong is the part under test. Everything below is pure — a
 * selection in, a selection out — and `PageSelector.tsx` holds it in one piece of state and
 * renders it.
 *
 * ## The two decisions worth arguing about
 *
 * **A plain click toggles.** It does not replace the selection with the one page clicked,
 * which is what a file manager does. The metaphor is different: there is no "current page"
 * being navigated to, the user is building a set of pages to remove or extract, and a click
 * that silently discarded the other nineteen they had chosen would be the most expensive
 * mis-click in the product. Toggling also makes the control self-evident — a thing that
 * lights up when you press it and goes dark when you press it again needs no instruction.
 *
 * **A shift-click adds the range, it does not become the range.** Also against the file
 * manager, and for the same reason: somebody who has selected pages 1 to 5 and then
 * shift-clicks from 20 to 30 wants both, and under replace semantics has just lost the
 * first five with nothing to tell them it happened. Union means the only destructive action
 * in the component is one the user can see and undo by pressing the same page again.
 *
 * A consequence worth stating, since it is the cost of that choice: there is no gesture that
 * *narrows* a selection to a range. Clear-all and start again is the way, which is one extra
 * press in the rare case, against losing work in the common one.
 */

import { allPages, complementOf, normalisedPages } from '@misterpdf/core';

/**
 * Which pages are chosen, and where a range would be measured from.
 *
 * The anchor is interaction state and nothing else — it is never shown and never leaves
 * this module's functions — but it has to live beside the pages rather than in a second
 * piece of component state, because every operation here changes both and two pieces of
 * state that must agree are two pieces of state that will not.
 */
export interface PageSelection {
  /** Zero-based, ascending, no repeats. `normalisedPages` is what guarantees it. */
  readonly pages: readonly number[];
  /** The last page the user pressed, which is what a shift-click measures from. */
  readonly anchor: number | undefined;
}

/** Nothing chosen, and nowhere to measure a range from. */
export const NO_PAGES: PageSelection = Object.freeze({
  pages: Object.freeze<number[]>([]),
  anchor: undefined,
});

/** Is this page one of the chosen ones? */
export function isPageSelected(selection: PageSelection, page: number): boolean {
  return selection.pages.includes(page);
}

/** A page the document actually has. Every entry point guards, so none of them can be fed one it has not. */
function isWithin(page: number, pageCount: number): boolean {
  return Number.isSafeInteger(page) && page >= 0 && page < pageCount;
}

/**
 * Press a page: choose it if it was not chosen, un-choose it if it was.
 *
 * The anchor moves to the pressed page either way, including when the press removed it —
 * because the anchor records where the user's attention is, not what the selection
 * contains, and a shift-click after un-choosing a page still means "from there to here".
 *
 * A page outside the document returns the selection unchanged rather than throwing. The
 * component cannot produce one, since it only renders indices it was given a page for; a
 * caller that somehow does gets a no-op instead of a crash in the middle of an interface.
 */
export function togglePage(
  selection: PageSelection,
  page: number,
  pageCount: number,
): PageSelection {
  if (!isWithin(page, pageCount)) return selection;

  const chosen = isPageSelected(selection, page);
  const pages = chosen
    ? selection.pages.filter((candidate) => candidate !== page)
    : normalisedPages([...selection.pages, page]);

  return { pages, anchor: page };
}

/**
 * Shift-press a page: add every page between the anchor and this one, both ends included.
 *
 * Both directions, because a user drags their eye up a page grid as readily as down and
 * nothing on the screen says which end is the anchor. `7` then shift-`3` selects 3 to 7,
 * identically to `3` then shift-`7`.
 *
 * With no anchor — the first press of a fresh selection happened to be a shift-click —
 * this is a plain press. There is no range without two ends, and guessing the first page
 * of the document as the missing one would select pages nobody pointed at.
 */
export function extendSelection(
  selection: PageSelection,
  page: number,
  pageCount: number,
): PageSelection {
  if (!isWithin(page, pageCount)) return selection;

  const { anchor } = selection;
  if (anchor === undefined || !isWithin(anchor, pageCount)) {
    return togglePage(selection, page, pageCount);
  }

  const from = Math.min(anchor, page);
  const to = Math.max(anchor, page);
  const span: number[] = [];
  for (let candidate = from; candidate <= to; candidate += 1) {
    span.push(candidate);
  }

  // Union rather than replacement, for the reason in this file's heading. The anchor moves
  // to the pressed page, so a second shift-click carries on from where the first stopped.
  return { pages: normalisedPages([...selection.pages, ...span]), anchor: page };
}

/**
 * Choose every page.
 *
 * The anchor is cleared rather than set to the first or last page. After select-all there is
 * no page the user pointed at, and inventing one would make the next shift-click select a
 * range measured from somewhere they never pressed.
 */
export function selectEveryPage(pageCount: number): PageSelection {
  return { pages: allPages(pageCount), anchor: undefined };
}

/** Choose nothing. */
export function clearPages(): PageSelection {
  return NO_PAGES;
}

/**
 * Choose exactly the pages that were not chosen.
 *
 * The gesture that makes a twelve-page selection out of two presses on a fourteen-page
 * document, which is why all four tools offer it: "remove everything except these" is how
 * people describe the job at least as often as the other way round.
 *
 * The anchor is cleared for the same reason as select-all: afterwards, no page on the screen
 * is one the user pressed.
 */
export function invertPages(selection: PageSelection, pageCount: number): PageSelection {
  return { pages: complementOf(selection.pages, pageCount), anchor: undefined };
}
