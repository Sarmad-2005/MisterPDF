/**
 * What a tool checks about its input before it does any work — D-5, D-6, FR-601.
 *
 * Two checks, both of which merge and split wrote out by hand and both of which every
 * remaining FR-100 tool will need.
 *
 * ## Why a tool re-checks what intake already established
 *
 * Intake validates formats by content inspection (FR-220) and the registry says how many
 * documents a route accepts, so on the web tier these can never fire. They are here for
 * the two callers that do not go through either: the server-side equivalent and the
 * programmatic interface (FR-601). A JSON caller sending one document to merge, or a
 * spreadsheet to a PDF tool, is better served by `invalid_input` and `unsupported_format`
 * than by the `internal_error` an unguarded run eventually produces.
 *
 * So this is a contract check rather than a sniff. The tool does not re-inspect the bytes;
 * it refuses to proceed on a claim it cannot honour.
 *
 * ## Why they return rather than throw
 *
 * The caller decides, and the result can be asserted on directly in a test. It is the
 * convention `classifyDocumentFailure` and the intake checks in `packages/ui` already
 * follow, so a tool body reads as a sequence of checks rather than as a mix of two styles.
 */

import { createError, type ToolError } from '../errors/create.js';
import type { FormatId } from '../errors/kinds.js';
import { isEmptySelection, isPageOrder, pagesWithin } from '../pages/selection.js';
import type { InputDocument } from './contract.js';

/**
 * How many documents an operation is meaningful for.
 *
 * `max` is optional because unbounded is a real answer: merge takes any number, and one
 * document merges to a copy of itself, which is what the operation means. Split takes
 * exactly one, expressed as `{ min: 1, max: 1 }` — there is no sensible reading of
 * "split these two documents" into one operation, because the page numbers the user typed
 * would refer to two different documents.
 */
export interface DocumentBounds {
  readonly min: number;
  readonly max?: number;
}

/**
 * Refuse the wrong number of documents.
 *
 * `InvalidInput{file-selection}` in both directions. Not a kind per direction: the
 * rendered message tells the user what to do about their selection, and "too few" and
 * "too many" are the same instruction — change what you selected (UI-10).
 */
export function checkDocumentCount(
  documents: readonly InputDocument[],
  bounds: DocumentBounds,
): ToolError | undefined {
  const count = documents.length;
  const tooFew = count < bounds.min;
  const tooMany = bounds.max !== undefined && count > bounds.max;
  if (tooFew || tooMany) {
    return createError('InvalidInput', { expectation: 'file-selection' });
  }
  return undefined;
}

/**
 * Refuse a document whose format the tool does not accept.
 *
 * The first offending format is the one reported. Reporting every one would need a list in
 * the error detail, and a user who dropped a spreadsheet and a photograph on a PDF tool is
 * being told the same thing twice.
 *
 * `accepted` is the tool's own list, which is also what the registry advertises for the
 * route — so the formats a route offers and the formats its refusal names cannot drift
 * apart. The tool holds its own copy rather than reading the registry, because the two
 * FR-601 callers do not have one.
 */
export function checkAcceptedFormats(
  documents: readonly InputDocument[],
  accepted: readonly FormatId[],
): ToolError | undefined {
  for (const document of documents) {
    if (!accepted.includes(document.format)) {
      return createError('UnsupportedFormat', { detected: document.format, accepted });
    }
  }
  return undefined;
}

/**
 * Refuse a page selection the document cannot satisfy — FR-103, FR-104, FR-106.
 *
 * Two mistakes, one kind. `InvalidInput{page-selection}` covers both an empty selection and
 * one naming a page the document has not got, for the same reason `checkDocumentCount` covers
 * too few and too many with one: the rendered message tells the user what to do about their
 * selection, and "you have not chosen anything" and "page 40 of a 10-page document" are
 * answered by the same instruction — change what you chose (UI-10).
 *
 * Only the worker can make this check, which is why it is a tool's rather than the
 * interface's: the page count exists after the document is parsed and nowhere before. The
 * grid cannot produce an out-of-bounds index because it only renders pages it was given, so
 * on the web tier this fires for nobody; the two FR-601 callers can produce one trivially,
 * and `invalid_input` is what they can act on where `internal_error` is not.
 *
 * Nothing is clamped and nothing is dropped. See `pages/selection.ts` for why at length.
 */
export function checkPageSelection(
  pages: readonly number[],
  pageCount: number,
): ToolError | undefined {
  if (isEmptySelection(pages) || !pagesWithin(pages, pageCount)) {
    return createError('InvalidInput', { expectation: 'page-selection' });
  }
  return undefined;
}

/**
 * Refuse an order that is not a rearrangement of the whole document — FR-105.
 *
 * Organize pages is the one tool whose page list is a sequence rather than a set, and the
 * property it needs is stronger than `checkPageSelection`'s: every page exactly once. A list
 * that is merely in bounds and the right length — `[0, 0, 1]` over three pages — silently
 * duplicates one page and loses another, and comes back as a finished PDF that looks right
 * until the user counts.
 *
 * The same kind as a bad selection, deliberately. A user who has somehow produced an
 * incoherent arrangement is told to change their arrangement; a second kind would mean a
 * second message saying the same thing.
 */
export function checkPageOrder(
  order: readonly number[],
  pageCount: number,
): ToolError | undefined {
  if (!isPageOrder(order, pageCount)) {
    return createError('InvalidInput', { expectation: 'page-selection' });
  }
  return undefined;
}
