/**
 * A set of chosen pages — FR-103, FR-104, FR-105, FR-106.
 *
 * `ranges.ts` reads `1-3, 7, 10-12`, which is what somebody *types*. This is what somebody
 * *picks*: four tools in Batch A put the pages of a document on the screen and ask the user
 * to choose among them, and what comes back is a set of indices rather than a line of text.
 * The two are not the same problem and neither reduces to the other — a range list is prose
 * that may be nonsense, a selection is a set that may be out of bounds — but they meet here,
 * because `pageIndicesOf` turns one into the other and everything below works on the result.
 *
 * ## Why this is in `packages/core` rather than in `packages/ui`
 *
 * Because both ends need it and they are in different packages. The interface needs it to
 * know what invert-selection means and which thumbnails are lit; the tool needs it to refuse
 * a selection naming a page the document has not got, which only the worker can decide since
 * only it has the page count. Putting it in `packages/ui` would put it out of INV-1's reach
 * — a tool may import `packages/core` and `packages/archive`, and nothing else — so the tool
 * would get its own copy, and the copy that drifts is the one that decides whether a user's
 * pages are deleted.
 *
 * The interaction half stays out of here, in `packages/ui/src/pages/selection.ts`: what a
 * shift-click means is a property of a pointing device, and `packages/core` has never heard
 * of one.
 *
 * ## Zero-based, and said so in every name
 *
 * Every function here speaks indices, counting from zero, because every page-tree API does.
 * `pageIndicesOf` already made that conversion once and named itself after the result for
 * the same reason. A user counts from one; the conversion happens at the edge, and nothing
 * below this line has to remember which convention it is holding.
 *
 * ## Nothing is repaired, and the ordering is not a courtesy
 *
 * `normalisedPages` sorts and de-duplicates, which looks like repair and is not: a set has
 * no order and no multiplicity, so sorting a selection changes nothing about which pages
 * were chosen. What is *not* repaired is a page the document has not got. `pagesWithin`
 * answers whether the selection is valid and the caller refuses; nothing is clamped to the
 * last page and nothing is dropped, for the reason `ranges.ts` gives at length — handing
 * back ten pages to somebody who asked for fifty is a wrong answer dressed as a right one.
 *
 * The one place order *is* meaning rather than presentation is `isPageOrder`, which is
 * FR-105: a new arrangement of the same pages. That is a sequence, not a set, and it is the
 * only function here that must not sort its argument.
 */

/** A whole number that could index a page of some document. */
function isPageIndex(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * The same selection, ascending and without repeats.
 *
 * A selection is a set: `[3, 1, 3]` and `[1, 3]` choose the same pages, and a tool handed
 * the first should do what it would have done with the second. Repeats are not hypothetical
 * — a programmatic caller assembling a selection from two ranges that overlap (FR-601) sends
 * them, and a tool that extracted page 3 twice because it was named twice would be obeying
 * the letter of a request nobody made.
 *
 * Ascending because the output has to come out in document order. `extract-pages` asked for
 * `[5, 2]` produces a document whose pages are 2 then 5: the user chose *which* pages, and
 * FR-105 is the tool that chooses the order. One representation per decision, which is the
 * argument merge makes about not carrying a permutation beside an ordered input.
 */
export function normalisedPages(pages: readonly number[]): readonly number[] {
  return [...new Set(pages)].sort((a, b) => a - b);
}

/**
 * Does every page in this selection exist in a document of `pageCount` pages?
 *
 * The half only the worker can decide, exactly as `rangeWithin` is for a typed range: the
 * interface rendered a thumbnail per page and cannot produce an index it did not render,
 * while a programmatic caller has nothing stopping it asking for page 900 of a 10-page
 * document. One error kind for both, `InvalidInput{page-selection}`, so the user meets one
 * message for one mistake however far it got (UI-10).
 *
 * An empty selection is *within* any document and is refused separately, because the two
 * are different mistakes with different corrections: "you asked for a page that is not
 * there" and "you have not chosen anything yet". `isEmptySelection` is the other half.
 */
export function pagesWithin(pages: readonly number[], pageCount: number): boolean {
  return pages.every((page) => isPageIndex(page) && page < pageCount);
}

/** Nothing chosen. Separate from `pagesWithin` because it is a different correction. */
export function isEmptySelection(pages: readonly number[]): boolean {
  return pages.length === 0;
}

/**
 * The pages this selection did *not* choose, ascending.
 *
 * Two callers, which is why it is here rather than in either. Invert-selection is this
 * function (FR-103 to FR-106 all offer it), and so is Remove pages: deleting the chosen
 * pages is keeping their complement, and a tool that walked the document removing pages
 * one at a time would be re-indexing underneath itself after every removal — the classic
 * way to delete page 4 and then page 6 and find page 7 gone. Expressing removal as "build
 * the complement" makes that whole class of bug unreachable.
 */
export function complementOf(
  pages: readonly number[],
  pageCount: number,
): readonly number[] {
  const chosen = new Set(pages);
  const rest: number[] = [];
  for (let page = 0; page < pageCount; page += 1) {
    if (!chosen.has(page)) rest.push(page);
  }
  return rest;
}

/**
 * Every page of a document, ascending. What select-all selects.
 *
 * `pageCount` of zero gives an empty selection rather than a refusal: a document with no
 * pages is a question about the document, and `loadDocument` has already answered it.
 */
export function allPages(pageCount: number): readonly number[] {
  const pages: number[] = [];
  for (let page = 0; page < pageCount; page += 1) {
    pages.push(page);
  }
  return pages;
}

/**
 * Is this a rearrangement of the whole document, and nothing else? — FR-105.
 *
 * The one function here that reads its argument as a sequence. Organize pages receives an
 * order and writes the document out in it, so the property that matters is not "are these
 * pages in range" but "is every page here exactly once": a missing index silently drops a
 * page and a repeated one silently duplicates it, and both come back as a finished PDF that
 * looks right until the user counts. The length check is what makes it a permutation rather
 * than merely a valid selection — `[0, 0, 1]` over three pages passes `pagesWithin` and is
 * not an arrangement of anything.
 *
 * Deliberately not "is it a *different* arrangement". Reordering a document into the order
 * it was already in is a copy of itself, which is the same answer merge gives for one
 * document, and refusing it would mean a programmatic caller has to diff before it can call.
 */
export function isPageOrder(order: readonly number[], pageCount: number): boolean {
  if (order.length !== pageCount) return false;
  if (!pagesWithin(order, pageCount)) return false;
  return new Set(order).size === pageCount;
}
