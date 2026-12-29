/**
 * Turning what qpdf said into a kind from the taxonomy — FR-116, FR-117, UI-10, FR-703.
 *
 * The qpdf counterpart of `pdf-lib/errors.ts`, and it exists for the same reason: the two
 * failures users actually meet — a protected document and a damaged one — have a corrective
 * action, UI-10 requires it to be stated, and a tool that leans on the bridge's safety net
 * tells everyone with an encrypted PDF that the problem is ours.
 *
 * ## The exit status cannot do this on its own
 *
 * It was the first thing tried, because an integer is a far better discriminator than a
 * message. It does not work. Measured on qpdf 11.0.0 compiled to WebAssembly:
 *
 * | invocation                                   | status |
 * | -------------------------------------------- | ------ |
 * | `--decrypt` with the wrong password          | 2      |
 * | `--decrypt` over a truncated document        | 2      |
 * | `--decrypt` over a file with no PDF header   | 2      |
 * | `--encrypt` over an already-encrypted file   | 2      |
 *
 * One status, four different things to tell the user. The two subcommands qpdf documents for
 * exactly this — `--is-encrypted` and `--requires-password`, which are specified to answer
 * through their exit codes — are **broken in this build**: `--is-encrypted` returns 2 for a
 * plainly encrypted document and prints `invalid password`, and `--requires-password` returns
 * 3 when the supplied password is correct and 2 for every other case, including an
 * unencrypted file and a damaged one. Measured, both of them, on documents this suite builds.
 *
 * So the discriminator available is the message, as it is for pdf-lib, and matching on it is
 * the thing that works rather than the thing that reads best.
 *
 * ## What that costs, and what covers it
 *
 * The same two things `pdf-lib/errors.ts` sets out.
 *
 *   - **It is brittle across versions.** A reworded message degrades a file to
 *     `EngineFailure`, which is a regression that ships quietly. `protect-pdf.test.ts` and
 *     `unlock-pdf.test.ts` drive the real engine over real documents and assert the resulting
 *     kinds, so an engine upgrade that changes wording fails the build instead.
 *   - **A message contains the document.** qpdf interpolates object numbers and byte offsets:
 *     `in.pdf (xref stream: object 8 0, offset 806): expected endstream`. This file *reads*
 *     those strings and never carries one outward — what it returns is a `ToolError` whose
 *     detail is an enumerated stage, and `Safe<D>` makes a free-form string in a detail a
 *     compile error rather than a review note (SEC-11, FR-720). The file name in the message
 *     is `in.pdf`, which `program.ts` chose; the user's own name never reaches MEMFS.
 *
 * ## Why unrecognised is `EngineFailure` and not `Internal`
 *
 * Because something did run. pdf-lib is a library this code calls and a failure it cannot
 * explain is honestly ours; qpdf is a separate program behind an adapter, reached by
 * capability (INV-2), and an exit status it gave for a reason nobody here recognises is the
 * engine failing. `EngineFailure` also carries the status, which is a number and therefore the
 * one piece of reproduction context LOG-03 asks for that can be carried safely — and it is
 * `retryable: true` in the taxonomy, which is the right offer when nothing identified the
 * document as the problem.
 */

import { createError, type CorruptionStage, type ToolError } from '@misterpdf/core';

import { QPDF_OK, QPDF_WARNINGS, type QpdfOutcome } from './program.js';

/**
 * A fragment of a qpdf message, and where in the file it means reading stopped.
 *
 * Each fragment is the literal part of one message, cut before the first interpolation so
 * that nothing matched is ever document content. Ordered from the outside of the file inwards
 * — the header, then the cross-reference table and the objects it addresses, then the streams
 * inside them — because that is the order qpdf meets them and the first match wins.
 *
 * Lower case and matched case-insensitively, as in `pdf-lib/errors.ts`: the more robust
 * comparison against a program that may recapitalise a message, and these are a dependency's
 * diagnostics rather than anything a person reads, so they should not look like the catalogue
 * prose UI-11 reserves for `packages/core`. Do not tidy the capitals back.
 *
 * The first four were measured on this build against an empty file, a file with no header, a
 * header followed by nothing, a document truncated to half and to nine tenths of its length, a
 * document with `startxref` overwritten, and one with `trailer` misspelled. The rest are
 * qpdf's own well-known messages for the same layers, included because the measured set is a
 * sample of the damage a corpus contains and not the whole of it.
 */
const STAGE_BY_MESSAGE: readonly (readonly [string, CorruptionStage])[] = Object.freeze([
  // Measured: an empty file and a file that is not a PDF at all both warn here first. Content
  // inspection at intake (FR-220) catches a file that was never a PDF, so reaching this means
  // a header that is damaged rather than one that was never there.
  ["can't find pdf header", 'header'],
  ['not a pdf file', 'header'],

  // Measured on four separate shapes of truncation, and the commonest failure by far: a
  // download that stopped early, or a file written by something that did not rewrite the
  // table.
  ["can't find startxref", 'cross-reference-table'],
  ['expected n n obj', 'cross-reference-table'],
  ['unable to find trailer dictionary', 'cross-reference-table'],
  ['unable to find /root dictionary', 'cross-reference-table'],
  ['invalid /root', 'cross-reference-table'],
  ['unable to find object', 'cross-reference-table'],
  ['object has offset 0', 'cross-reference-table'],
  ['invalid xref', 'cross-reference-table'],

  // The page structure the objects describe.
  ['unable to find /pages', 'page-tree'],
  ['invalid /pages', 'page-tree'],
  ['page dictionary', 'page-tree'],

  // Inside a stream. Measured against a document whose `startxref` was overwritten, which
  // sends qpdf into the cross-reference stream and stops it there.
  ['expected endstream', 'stream'],
  ['unable to decode stream', 'stream'],
  ['stream data', 'stream'],
  ['unknown filter', 'stream'],
]);

/**
 * FR-117, LEG-04. The document is encrypted and the password we have does not open it.
 *
 * One message for two different things to say, which is why `passwordSupplied` is a parameter
 * rather than something inferred here: qpdf says `invalid password` whether it was given a
 * wrong password or none at all, and the two have different corrective actions. The user who
 * supplied nothing is told the document is protected; the one who supplied a password is told
 * that password did not open it. Neither is told anything about how many attempts they have,
 * because there is no attempt count — the system does not attempt recovery and must not look
 * as though it might (`ErrorDetail.PasswordIncorrect` says the same thing about its shape).
 */
const INVALID_PASSWORD = 'invalid password';

function corruptionStage(lowerCaseMessage: string): CorruptionStage | undefined {
  for (const [fragment, stage] of STAGE_BY_MESSAGE) {
    if (lowerCaseMessage.includes(fragment)) return stage;
  }
  return undefined;
}

/** Whether qpdf finished. 3 is warnings only, which is a document qpdf repaired as it read. */
export function qpdfSucceeded(outcome: QpdfOutcome): boolean {
  return (
    (outcome.status === QPDF_OK || outcome.status === QPDF_WARNINGS) &&
    outcome.output !== undefined &&
    outcome.output.length > 0
  );
}

/** What the caller knows that the message does not. */
export interface QpdfFailureContext {
  /**
   * Whether a password was supplied to this invocation.
   *
   * Decides between `PasswordRequired` and `PasswordIncorrect`, which are two different
   * sentences for the user. Protect passes `false` — it supplies no password to read with, so
   * `invalid password` there means the input was already encrypted and the right thing to say
   * is that it is protected.
   */
  readonly passwordSupplied: boolean;
}

/**
 * Classify a failed qpdf invocation.
 *
 * Returns a `ToolError` rather than throwing one, so the caller decides what to do with it and
 * so that it can be asserted on directly in a test — the same choice `classifyDocumentFailure`
 * makes, and for the same reason.
 *
 * The warning lines are searched as well as the error line. qpdf warns about the header and
 * then fails on the cross-reference table, and the header is the more useful of the two to
 * report: measured, a file that is not a PDF at all produces exactly that pair.
 */
export function classifyQpdfFailure(
  outcome: QpdfOutcome,
  context: QpdfFailureContext,
): ToolError {
  const said = outcome.diagnostics.join('\n').toLowerCase();

  if (said.includes(INVALID_PASSWORD)) {
    return context.passwordSupplied
      ? createError('PasswordIncorrect', {})
      : createError('PasswordRequired', {});
  }

  const stage = corruptionStage(said);
  if (stage !== undefined) return createError('CorruptDocument', { stage });

  // Unrecognised. See the heading: the engine ran and gave a status, which is a number and
  // carries nothing about the document, so it travels.
  return createError('EngineFailure', {
    capability: 'pdf-structure',
    exitCode: outcome.status,
  });
}
