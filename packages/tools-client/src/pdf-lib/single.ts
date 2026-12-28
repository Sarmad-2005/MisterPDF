/**
 * Opening the one document a page tool works on — FR-103, FR-104, FR-105, FR-106.
 *
 * Five lines at the top of four tools, and — as with `document.ts` — the five lines are not
 * the point. Every one of Batch A's tools begins the same way: refuse anything but exactly
 * one document, refuse anything but a PDF, load it with the two options that matter, and find
 * out how many pages it has. The fourth step is the reason this is a function rather than a
 * convention: `getPageCount` walks the page tree, so it is the first thing in a run that can
 * fail on a document that *loaded* cleanly, and it has to be attributed to the page tree
 * rather than to the bytes (see `DocumentPhase`). A tool that calls it outside a try block
 * reports "our fault" for a damaged file, which is the exact complaint `errors.ts` exists to
 * prevent.
 *
 * ## Why the page count comes back with the document
 *
 * Because every caller needs both and the count is what the caller's own checks are measured
 * against. Returning the document alone would make each of the four write the same guarded
 * `getPageCount` call, which is the line this exists to stop being written four times.
 *
 * ## Why this is not in `document.ts`
 *
 * `loadDocument` and `saveDocument` are for every pdf-lib tool there will ever be, including
 * merge, which loads many documents and counts none of them. This is for the ones that work
 * on exactly one document and ask it how long it is, which is a smaller and more specific
 * claim. Keeping them apart means a tool that needs the general thing does not import a
 * function that has decided its arity for it.
 */

import type { PDFDocument } from 'pdf-lib';
import {
  checkAcceptedFormats,
  checkDocumentCount,
  createError,
  throwToolError,
  type FormatId,
  type InputDocument,
  type ToolContext,
  type ToolInput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from './errors.js';
import { loadDocument } from './document.js';

/**
 * What a page tool accepts.
 *
 * Also the `accepted` list in the `UnsupportedFormat` error a refusal carries, so the formats
 * a route offers and the formats its refusal names cannot drift apart. Shared by all four
 * tools because all four accept the same one thing; a tool that ever accepts something else
 * passes its own list.
 */
export const PDF_ONLY: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/** Exactly one document, which is what every page tool is defined for. */
const ONE_DOCUMENT = Object.freeze({ min: 1, max: 1 });

/** An opened document, with the two things every page tool then needs from it. */
export interface SingleDocument {
  readonly document: PDFDocument;
  /** The input it came from, which is what an output name is derived from. */
  readonly source: InputDocument;
  readonly pageCount: number;
}

/**
 * Open the one document, or refuse with a kind from the taxonomy.
 *
 * There is no sensible reading of "remove pages 2 to 4 from these three documents" as one
 * operation — the page numbers would refer to three different documents — which is why the
 * bound is exact rather than a minimum. Split says the same thing for the same reason.
 *
 * `accepted` is a parameter with a default rather than a constant, so that a later page tool
 * accepting something other than a PDF does not have to stop using this.
 *
 * `updateMetadata` is passed straight through to `loadDocument`, where the reasoning is: it is
 * `false` for exactly one tool, Edit metadata (FR-121), because pdf-lib otherwise stamps its own
 * `/Producer` onto the document at load time and a metadata tool cannot be the one tool that
 * cannot control the metadata.
 */
export async function openSingleDocument(
  input: ToolInput,
  ctx: ToolContext,
  accepted: readonly FormatId[] = PDF_ONLY,
  updateMetadata = true,
): Promise<SingleDocument> {
  const wrongCount = checkDocumentCount(input.documents, ONE_DOCUMENT);
  if (wrongCount !== undefined) throwToolError(wrongCount);

  const wrongFormat = checkAcceptedFormats(input.documents, accepted);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);

  const source = input.documents[0];
  if (source === undefined) {
    // Unreachable past the count check, and handled rather than asserted away under
    // `noUncheckedIndexedAccess` — with the same kind that check would have produced.
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }

  ctx.onProgress({ determinacy: 'indeterminate', stage: 'load' });
  const document = await loadDocument(source.bytes, ctx, 'load', updateMetadata);

  // Separate from the load so that an unrecognised failure here is attributed to the page
  // tree rather than to the bytes. A file that is a PDF header and nothing usable loads
  // cleanly and throws from exactly this call.
  let pageCount: number;
  try {
    pageCount = document.getPageCount();
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
  }

  return { document, source, pageCount };
}
