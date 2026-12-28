/**
 * Opening and writing a document with pdf-lib — D-2, FR-117, UI-10, REL-03.
 *
 * Six lines in each of two tools, and the six lines are not the point: **the two load
 * options are**. Each has a paragraph of reasoning behind it, both were arrived at by
 * measurement rather than by reading the documentation, and a third tool that omits one
 * silently returns a damaged document. That is why this is a shared function rather than a
 * convention somebody is asked to remember.
 *
 * ## `ignoreEncryption` stays off
 *
 * With it on, pdf-lib parses an encrypted document's structure and then produces garbled
 * pages, because the content streams are still encrypted. That is a silent wrong answer in
 * place of a message telling the user to unlock the file first (FR-117, UI-10).
 *
 * ## `throwOnInvalidObject` is turned on, against the default
 *
 * By default pdf-lib recovers from an object it cannot parse: it warns, guesses at the
 * object's extent, and carries on. Measured, that is what a truncated PDF does — it merges,
 * silently, into a finished document with damage in the middle. Between a wrong answer
 * nobody notices and a message saying the document is damaged, UI-10 asks for the message.
 *
 * The trade is real and worth restating where it is now made for every tool at once: some
 * documents with minor faults that pdf-lib could have recovered from will be rejected, and
 * competitors are lenient here. The honest position is that nobody has measured how often
 * that recovery produces a *correct* result, and a document tool should not quietly return
 * a document the user did not ask for. Revisit with a real corpus (OI-03).
 *
 * ## `updateMetadata` is a parameter, and the default is pdf-lib's behaviour
 *
 * pdf-lib stamps `/Producer`, `/ModDate` and — where the document had none — `/Creator` and
 * `/CreationDate` onto every document it opens, at *load* time rather than at save time, unless
 * it is told not to. So every tool in this product hands back a document recording that it
 * passed through pdf-lib, which for twelve of them is a cosmetic change nobody asked for and for
 * Edit metadata (FR-121) is the tool failing at its one job: a strip-all that leaves
 * `Producer: pdf-lib` has not stripped the metadata.
 *
 * The parameter exists so that FR-121 can turn it off. The default stays `true`, which is
 * pdf-lib's own behaviour and what every existing caller already gets — changing it here would
 * change the output of twelve shipped tools in a change that is about one. That the default is
 * the wrong answer for all of them is a real finding and belongs in its own change, with its own
 * tests; it is recorded here rather than fixed quietly.
 *
 * ## Why the abort is re-checked
 *
 * `ctx.signal.throwIfAborted()` before the call cannot catch an abort that lands
 * mid-`await`. Without the second check, a user who pressed stop while a 40MB file was
 * parsing is shown a failure for a run they cancelled on purpose — and cancellation is not
 * a failure, which is why the taxonomy has no kind for it.
 */

import { PDFDocument } from 'pdf-lib';
import {
  createError,
  ToolErrorException,
  type FileContent,
  type ToolContext,
} from '@misterpdf/core';

import { classifyDocumentFailure, type DocumentPhase } from './errors.js';

/**
 * Load one document, or refuse with a kind from the taxonomy.
 *
 * `phase` decides what an *unrecognised* failure means and is passed through to the
 * classifier; see `DocumentPhase` there for why that distinction is load-bearing rather
 * than decorative. A caller reading bytes passes `'load'`; a caller walking a document that
 * has already parsed passes `'page-tree'`.
 */
export async function loadDocument(
  bytes: FileContent,
  ctx: ToolContext,
  phase: DocumentPhase = 'load',
  updateMetadata = true,
): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata });
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    throw new ToolErrorException(classifyDocumentFailure(thrown, phase));
  }
}

/**
 * Serialise a document, or refuse with a kind from the taxonomy.
 *
 * Writing fails for a different reason than reading does: by this point the document is
 * well formed and what runs out is room to serialise it. So a `RangeError` here is
 * `OutOfMemory` at `assemble` — REL-03 asks for the stage so the user is told which part of
 * the operation their device could not finish — and anything else is ours.
 *
 * `assemble` is the stage for every caller, including split, which serialises inside a loop
 * over its pieces. The stage names what the operation was doing, not where in the code it
 * was: building the finished file is assembly whether there is one of them or forty.
 */
export async function saveDocument(
  document: PDFDocument,
  ctx: ToolContext,
): Promise<Uint8Array> {
  try {
    return await document.save();
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    if (thrown instanceof RangeError) {
      throw new ToolErrorException(createError('OutOfMemory', { stage: 'assemble' }));
    }
    throw new ToolErrorException(createError('Internal', {}));
  }
}
