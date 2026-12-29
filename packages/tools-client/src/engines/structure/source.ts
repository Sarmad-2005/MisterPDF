/**
 * The one document a qpdf tool works on — FR-116, FR-117.
 *
 * `../../pdf-lib/single.ts` with the parsing taken out, and the omission is the whole point.
 *
 * ## Why these tools do not pre-flight with pdf-lib
 *
 * It was the first design, and it was wrong. Opening the document with pdf-lib before handing
 * it to qpdf would have given both tools `classifyDocumentFailure` for free — a well-tested
 * classifier that already maps an encrypted document to `PasswordRequired` and a damaged one
 * to a `CorruptionStage`. The cost is that the document is then parsed twice and two copies of
 * it are alive at once: pdf-lib holds the page graph as JavaScript objects while qpdf holds the
 * bytes in MEMFS plus its own working memory. HW-02 budgets 512MB for files up to 50MB and the
 * budgets are measured on a mid-range Android device, so the second parse is not a rounding
 * error — it is most of the budget, spent to improve an error message.
 *
 * `errors.ts` exists so that it does not have to be spent. The fragments it matches on
 * were measured against the same damaged documents, and the suites pin them.
 *
 * So what is left here is the part that costs nothing: refuse the wrong number of documents and
 * the wrong format before a byte is read. Both bounds are also the route's (INV-5), and both
 * are restated here because the contract has to hold for a programmatic caller that has no
 * registry (FR-601).
 */

import {
  checkAcceptedFormats,
  checkDocumentCount,
  createError,
  throwToolError,
  type FormatId,
  type InputDocument,
  type ToolInput,
} from '@misterpdf/core';

/** What a qpdf tool accepts, and the `accepted` list a refusal carries. */
export const PDF_ONLY: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/** Exactly one document. Encryption is a property of a file, and these tools change one. */
const ONE_DOCUMENT = Object.freeze({ min: 1, max: 1 });

/**
 * The one document, checked but not parsed.
 *
 * Returns the `InputDocument` rather than bytes, because the caller needs the name to derive an
 * output name from and the format to build it with — and because handing back the branded
 * `FileContent` keeps the bytes inside the type that cannot be passed to a log (INV-6).
 */
export function singleStructureSource(input: ToolInput): InputDocument {
  const wrongCount = checkDocumentCount(input.documents, ONE_DOCUMENT);
  if (wrongCount !== undefined) throwToolError(wrongCount);

  const wrongFormat = checkAcceptedFormats(input.documents, PDF_ONLY);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);

  const source = input.documents[0];
  if (source === undefined) {
    // Unreachable past the count check, and handled rather than asserted away under
    // `noUncheckedIndexedAccess` — with the same kind that check would have produced.
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }

  return source;
}
