/**
 * Turning what pdf.js throws into a kind from the taxonomy — FR-112, FR-113, FR-114, UI-10.
 *
 * The pdf.js counterpart of `../pdf-lib/errors.ts`, and it works in the opposite way, which
 * is the one thing worth knowing about it. pdf-lib's error classes do not survive
 * `instanceof`, so that classifier matches on messages; pdf.js is published as modern
 * JavaScript and sets `name` explicitly on each of its exceptions, so this one matches on
 * `name` and never reads `message` at all.
 *
 * Not reading `message` is deliberate rather than tidy. pdf.js interpolates document detail
 * into its messages the way pdf-lib does, and a classifier that matched on them would be one
 * careless `detail: { message }` away from putting document content into an error (SEC-11,
 * FR-720). Matching on a name the library controls and the taxonomy maps keeps it structural.
 *
 * `instanceof` against pdf.js's exported exception classes would also be wrong for a subtler
 * reason: it holds only against the copy of the library in the chunk that threw, and the
 * raster tools load pdf.js through a dynamic import into a chunk of its own. A name crosses
 * that boundary intact.
 *
 * ## Why this moved out of `apps/web`
 *
 * It was written for the page-thumbnail renderer and lived beside it in `apps/web`. Three
 * tools now need the same mapping, and INV-1 forbids `packages/tools-client` from importing
 * an app — so the choice was to duplicate it or to move it here and have `apps/web` import it
 * from this side, which the dependency direction permits.
 *
 * Duplicating it would have been the worse of the two by some distance. The failure mode of
 * this file is a pdf.js upgrade that renames an exception, which silently degrades every real
 * failure to `Internal` — a regression that ships. One copy fails one test; two copies fail
 * one test and leave the other quietly wrong.
 */

import { createError, type ToolError } from '@misterpdf/core';

/**
 * Classify a failure from opening or rendering a document with pdf.js.
 *
 * Returns a `ToolError` rather than throwing one, so the caller decides what to do with it
 * and so that it can be asserted on directly — the same shape as `classifyDocumentFailure`.
 */
export function classifyRenderFailure(thrown: unknown): ToolError {
  if (thrown instanceof RangeError) {
    return createError('OutOfMemory', { stage: 'process' });
  }

  if (thrown instanceof Error) {
    switch (thrown.name) {
      // The document is encrypted and we have no password for it (FR-117, LEG-04).
      case 'PasswordException':
        return createError('PasswordRequired', {});
      // Not a PDF, or a PDF whose structure pdf.js will not accept. Intake established the
      // format by content inspection (FR-220), so reaching here means damage rather than the
      // wrong kind of file — the same conclusion `classifyDocumentFailure` draws.
      //
      // `MissingPDFException` and `UnexpectedResponseException` are a document that
      // references bytes which are not there, which is the same conclusion by a different
      // route. The three share a stage because the user's correction is the same for all of
      // them: this file is damaged, try another copy.
      case 'InvalidPDFException':
      case 'MissingPDFException':
      case 'UnexpectedResponseException':
        return createError('CorruptDocument', { stage: 'cross-reference-table' });
      default:
        break;
    }
  }

  return createError('Internal', {});
}
