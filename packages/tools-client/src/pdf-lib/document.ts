/**
 * Opening, creating and writing a document with pdf-lib — D-2, FR-117, FR-121, UI-10, REL-03.
 *
 * Six lines in each of two tools, and the six lines are not the point: **the three load
 * options are**. Each has a paragraph of reasoning behind it, each was arrived at by
 * measurement rather than by reading the documentation, and a tool that omits one silently
 * returns a damaged document or a document it has written its own name into. That is why this is
 * a shared function rather than a convention somebody is asked to remember.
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
 * ## `updateMetadata` is turned off, against the default, for every tool
 *
 * pdf-lib stamps `/Producer`, `/ModDate` and — where the document had none — `/Creator` and
 * `/CreationDate` onto every document it opens, at *load* time rather than at save time, unless
 * it is told not to. There is no caller in this product for which that is the right answer, and
 * it is wrong in three separate ways.
 *
 * It **writes a third party's name into the user's file.** The product's whole claim is that the
 * document never leaves the device, and the document then arrives at its destination announcing
 * which library opened it. Nobody asked for that, and the person it is disclosed to is whoever
 * the user sends the file to rather than us.
 *
 * It **destroys a fact the document carried.** `/ModDate` is overwritten with the moment the
 * button was pressed, so somebody who turns one page of a contract the right way up finds its
 * modification date reset to today. That is the one field on a document people rely on being
 * automatic, and automatic-and-wrong is worse than absent: it is a false statement about when the
 * document was last changed, written by a tool the user asked to rotate a page.
 *
 * And it **made FR-121 impossible.** A metadata editor cannot be the one tool that cannot control
 * the metadata; a strip-all that returns `Producer: pdf-lib` has not stripped anything.
 *
 * Turning it off was initially scoped to FR-121 alone, as a parameter defaulting to pdf-lib's
 * behaviour, on the grounds that changing twelve shipped tools did not belong in a change about
 * one. That reading was wrong in the direction that leaves a defect shipped: the twelve were not
 * relying on the stamp, no test asserted it, and "the default is wrong for every caller" is a
 * reason to change the default rather than to document it. The parameter is gone and the option
 * is off everywhere, which is also what makes it unforgettable — there is no longer a way to
 * spell the wrong behaviour.
 *
 * What this does **not** do is strip metadata the document already had. A tool preserves what it
 * was given; removing it is FR-121's own action, which the user has to ask for.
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
): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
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

/**
 * Start a new document, with the same stamp turned off.
 *
 * ## Why this exists at all
 *
 * Because `updateMetadata` is a *create* option as well as a load option, and turning it off in
 * `loadDocument` alone fixes nothing for the five tools that build a new document and copy pages
 * into it — merge, split, remove, extract and organize — or for the one that builds a document
 * out of images. Those outputs come from `PDFDocument.create()`, whose constructor stamps the
 * same four entries, so a reader opening a merged file still finds pdf-lib's name on it. One of
 * the two halves fixed is the worst outcome available: the behaviour looks fixed in every tool
 * somebody checks first.
 *
 * It is a function rather than a note in a review checklist for the reason the whole module
 * exists: `PDFDocument.create()` reads as complete and is wrong, and nothing about the call site
 * tells the next person that an option is missing.
 *
 * ## What a created document then says about itself
 *
 * Nothing. No `/Producer`, no `/Creator`, and no dates — a merged document carries no metadata
 * at all unless some later tool is told to put some there, because none of pdf-lib's four entries
 * are facts about the user's document and three of them are facts about us.
 *
 * Not carrying the *source* document's metadata forward is a separate question and deliberately
 * not answered here: merge has several sources and no basis for choosing between them, and the
 * single-source tools would need a product decision about whether "extract pages 2 to 4" inherits
 * the original's title. Either way it is a tool's decision, not this function's.
 */
export async function newDocument(): Promise<PDFDocument> {
  return PDFDocument.create({ updateMetadata: false });
}
