/**
 * Turning what pdf-lib throws into a kind from the taxonomy — FR-102, UI-10, REL-03.
 *
 * Separate from `split-pdf.ts` because it holds the most cases and the least splitting, and
 * because it is the file worth reading on its own when someone reports a message that was
 * wrong for their file.
 *
 * ## This is a copy of `../merge-pdf/errors.ts`, on purpose
 *
 * Near enough line for line. Split is the second tool built, and it is built standalone so
 * that the abstraction the two of them want can be derived from two real examples rather
 * than guessed at from one. `docs/duplication-report.md` is the output of that exercise and
 * this file is its first and largest entry: a pdf-lib error classifier is not a property of
 * splitting or of merging, it is a property of the engine, and on the evidence of two tools
 * it belongs in one place that every pdf-lib-backed tool reaches.
 *
 * Until that move happens, the two copies must be kept in step by hand, which is the cost
 * this exercise is measuring. Anything learned about pdf-lib's messages here applies there.
 *
 * ## Why map at all, rather than letting the bridge do it
 *
 * `serveToolModule` already closes the taxonomy: anything a tool throws that is not a
 * `ToolError` becomes `Internal`, so nothing unclassified reaches a user. That is a safety
 * net, not a design. `Internal` renders as a failure with no corrective action, and for the
 * two failures users will actually meet — a password-protected file and a damaged one —
 * there *is* a corrective action, and UI-10 requires it to be stated. A tool that leans on
 * the net tells every user with an encrypted PDF that the problem is ours.
 *
 * ## Why this matches on messages, which looks wrong and is not
 *
 * pdf-lib exports precise error classes — `EncryptedPDFError`, `MissingPDFHeaderError`,
 * `CorruptPageTreeError` — and `instanceof` against them **does not work**. Its published
 * build is transpiled to ES5, where subclassing a built-in is broken:
 *
 *     function MissingPDFHeaderError(pos) {
 *       var _this = this;
 *       _this = _super.call(this, msg) || this;   // Error.call returns a NEW object
 *       return _this;                             // ...which is what the constructor returns
 *     }
 *
 * `Error.call(this, msg)` returns a fresh `Error` rather than initialising `this`, the
 * constructor returns that object, and the subclass prototype is lost. Every pdf-lib error
 * arrives as a plain `Error` with `name === 'Error'`: measured, not assumed.
 *
 * So the discriminator available is the message, and matching on it is the only thing that
 * works rather than the thing that reads best. Two consequences are handled deliberately:
 *
 *   - **It is brittle across versions.** A reworded message silently degrades every file to
 *     `Internal`, which is the kind of regression that ships. `merge-pdf.test.ts` drives the
 *     real library over real documents and asserts the resulting kinds, so a pdf-lib upgrade
 *     that changes wording fails the build instead. `split-pdf.test.ts` does the same, over
 *     its own copy of the fixtures.
 *   - **A message can contain the document.** `NumberParsingError` interpolates the number
 *     it read out of the file; `UnrecognizedStreamTypeError` interpolates a stream type.
 *     This file *reads* those strings and never carries one outward: what it returns is a
 *     `ToolError` whose detail is an enumerated stage, and `Safe<D>` makes a free-form
 *     string in a detail a compile error rather than a review note (SEC-11, FR-720).
 *
 * ## Why the stages are distinguished
 *
 * `CorruptDocument` carries a `CorruptionStage`, and filling it in accurately is FR-703:
 * the failure taxonomy drives prioritisation. A thousand reports of `corrupt_document` says
 * nothing; a thousand at `stream` and none at `header` says the parser meets a kind of file
 * it cannot read. A guessed stage produces the same analytics as no stage at all.
 */

import { createError, type CorruptionStage, type ToolError } from '@misterpdf/core';

/**
 * A fragment of a pdf-lib message, and where in the file it means parsing stopped.
 *
 * Each fragment is the literal part of one error's template, chosen before the first
 * interpolation so that nothing matched is ever document content. Ordered from the outside
 * of the file inwards — the header, then the cross-reference table and the objects it
 * addresses, then the page tree those objects describe, then the streams inside the pages —
 * because that is the order a parser meets them and the first match wins.
 *
 * Written in lower case and matched case-insensitively, for two reasons. It is the more
 * robust comparison against a library that may recapitalise a message in a later version.
 * And these are a dependency's diagnostic strings rather than anything a person reads, so
 * they should not look like the catalogue prose that UI-11 reserves for `packages/core`.
 * Do not tidy the capitals back.
 */
const STAGE_BY_MESSAGE: readonly (readonly [string, CorruptionStage])[] = Object.freeze([
  // MissingPDFHeaderError. Content inspection at intake (FR-220) catches a file that is
  // not a PDF at all, so reaching here means a header that is damaged rather than absent.
  ['no pdf header found', 'header'],

  // The cross-reference table and the object layer it addresses. A truncated download and
  // a file saved by something that did not rewrite the table both land here, and between
  // them they are the common case.
  ['did not find expected keyword', 'cross-reference-table'],
  ['missing catalog', 'cross-reference-table'],
  ['failed to parse number', 'cross-reference-table'],
  ['failed to parse pdf object starting with', 'cross-reference-table'],
  ['failed to parse invalid pdf object', 'cross-reference-table'],
  ['trying to parse invalid object', 'cross-reference-table'],
  ['expected next byte to be', 'cross-reference-table'],
  ['parser stalled', 'cross-reference-table'],
  ['unbalanced parenthesis', 'cross-reference-table'],

  // The structure the objects describe. `UnexpectedObjectTypeError` belongs here rather
  // than above: by the time a type is unexpected the objects have parsed, and something
  // that referenced a dictionary found a number.
  ['due to corrupt page tree', 'page-tree'],
  ['expected instance of', 'page-tree'],

  // Inside a page. Not something a user can be expected to understand, but a different
  // problem from a broken file, and FR-703 needs it counted separately.
  ['failed to parse pdf stream', 'stream'],
  ['unrecognized stream type', 'stream'],
  ['stream encoding not supported', 'stream'],
]);

/**
 * FR-117, LEG-04. The document is encrypted and we have no password for it.
 *
 * Matched on the literal opening of pdf-lib's `EncryptedPDFError` message. The catalogue
 * text for `PasswordRequired` is deliberate about not implying we could get in.
 */
const ENCRYPTED_MESSAGE = 'is encrypted';

function corruptionStage(lowerCaseMessage: string): CorruptionStage | undefined {
  for (const [fragment, stage] of STAGE_BY_MESSAGE) {
    if (lowerCaseMessage.includes(fragment)) return stage;
  }
  return undefined;
}

/**
 * Which part of handling the document failed.
 *
 * Not decoration: it decides what an *unrecognised* error means, and the two answers are
 * different. A pdf-lib build whose messages have been reworded, or a genuine bug of ours,
 * can throw something unrecognised while reading a file — `Internal` is the honest answer
 * there. Reading the page tree of a document that has already parsed is another matter: by
 * then the bytes are accepted and the structure is what is being walked, so an
 * unrecognised failure is overwhelmingly a damaged document.
 *
 * This is a measured case rather than a hypothetical one. A file that is a PDF header
 * followed by nothing usable — `%PDF-1.7` and a line of text — loads without complaint and
 * then throws a bare `TypeError: Cannot read properties of undefined (reading 'Pages')`
 * from pdf-lib's page-tree walk. Split meets it earlier than merge does, because it asks
 * for a page count before it copies anything. That is a damaged document by any reading, and classifying
 * it as `Internal` tells the user the fault is ours.
 *
 * Classifying by *where* it failed rather than by what it said is also the only portable
 * option: a `TypeError` message is written by the JavaScript engine, so matching on that
 * text would work in Chrome and not in Safari — and the performance budgets are measured on
 * a phone.
 */
export type DocumentPhase = 'load' | 'page-tree';

/**
 * Classify a failure from loading or copying one document.
 *
 * Returns a `ToolError` rather than throwing one, so the caller decides what to do with it,
 * and so that it can be asserted on directly in a test. A classifier that threw would have
 * made that choice for every future caller.
 */
export function classifyDocumentFailure(thrown: unknown, phase: DocumentPhase): ToolError {
  // A failed allocation, checked before the message branches because a `RangeError` has a
  // message too and it is not one of pdf-lib's. HW-02 budgets 512MB for files up to 50MB
  // and the budgets are measured on a mid-range Android device, so this is a failure users
  // meet rather than a theoretical one. `serveToolModule` reaches the same kind for a bare
  // `RangeError` using the last reported stage; doing it here names the stage for certain.
  if (thrown instanceof RangeError) {
    return createError('OutOfMemory', { stage: 'process' });
  }

  if (thrown instanceof Error) {
    const message = thrown.message.toLowerCase();
    if (message.includes(ENCRYPTED_MESSAGE)) {
      return createError('PasswordRequired', {});
    }
    const stage = corruptionStage(message);
    if (stage !== undefined) return createError('CorruptDocument', { stage });
  }

  // Unrecognised, while walking a document that has already parsed: damaged, and the stage
  // is where it happened. See `DocumentPhase` for why this is decided by phase rather than
  // by the message.
  if (phase === 'page-tree') {
    return createError('CorruptDocument', { stage: 'page-tree' });
  }

  // Unrecognised, while reading the bytes. `Internal` is honest here — it may be our bug or
  // a reworded dependency — and the bridge would reach it anyway. Reaching it here keeps
  // the decision visible instead of implicit.
  return createError('Internal', {});
}
