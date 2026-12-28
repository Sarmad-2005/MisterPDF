/**
 * Unlock PDF — FR-117, LEG-04.
 *
 * Remove encryption from a document whose password the user supplies. A tool is
 * `(buffers, options) => buffers` (INV-1).
 *
 * ## What this tool is not, and why that is written in the code rather than only in a policy
 *
 * FR-117 is explicit: "remove encryption from a document for which the user supplies the
 * correct password. The system shall not attempt password recovery or cracking." LEG-04 adds
 * that the route must state that the user has to supply the password and has to be authorised
 * to remove the protection.
 *
 * So there is no recovery here, no brute force, no dictionary, no list of common passwords, and
 * nothing that would work without the password. The shape of the code is what makes that a
 * property rather than a promise:
 *
 *   - **One password, one attempt.** The options carry a single string and the engine is
 *     invoked exactly once. There is no loop and nothing to iterate over. `unlock-pdf.test.ts`
 *     counts the invocations, because "we do not retry" is the kind of claim that stops being
 *     true by accident when somebody adds a fallback.
 *   - **No attempt counter anywhere.** `ErrorDetail.PasswordIncorrect` is `NoDetail` and says
 *     why in `packages/core`: a count would imply there is a budget of attempts, and a tool that
 *     looks as though it might recover a password is a tool people will ask to.
 *   - **Nothing is derived from a failure.** A wrong password produces one kind from the
 *     taxonomy and no information about how wrong it was.
 *
 * A session proposing to add recovery should be refused and the person told. That is not a
 * stylistic preference: the feature is a password cracker, and shipping one as a free
 * browser-side service attached to a document-tools brand is a different product with a
 * different legal position.
 *
 * ## An unprotected document is not an error
 *
 * Running this over a document with no encryption returns a copy of it. That is qpdf's own
 * behaviour and it is the right one, for the reason the registry gives about merging a single
 * document: one document merges to a copy of itself, and that is a well-defined operation a
 * programmatic caller may legitimately ask for (FR-601). Refusing would also mean telling
 * somebody their file is "not encrypted" as though they had done something wrong, when the
 * thing they wanted — a document they can open freely — is what they already have.
 *
 * ## Why the password may begin with a dash here and not in Protect
 *
 * Because decryption takes it as `--password=<value>`, which is one argument however it is
 * spelled, while `--encrypt` takes its passwords positionally and qpdf 11.0.0 treats a leading
 * dash as an option wherever it appears. The asymmetry is the engine's, it is measured, and it
 * runs in the forgiving direction: a document protected elsewhere with such a password can
 * still be unlocked here.
 *
 * > FR-100, FR-117, LEG-04, FR-501, INV-1, INV-2, INV-6, UI-04, UI-10, DC-06, FR-601
 */

import {
  asFileContent,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyQpdfFailure, qpdfSucceeded } from '../qpdf/errors.js';
import {
  invokeQpdf,
  QPDF_INPUT,
  QPDF_OUTPUT,
  type QpdfLoader,
} from '../qpdf/program.js';
import { singleQpdfSource } from '../qpdf/source.js';

/** What unlocking can be told. One field, and there will not be a second — see the heading. */
export interface UnlockPdfOptions {
  /**
   * The password that opens the document, as the user supplied it.
   *
   * Either password works: a PDF's owner password opens the document as well as its user
   * password, and qpdf accepts whichever it is given. Somebody holding only the owner password
   * is as entitled to remove the protection as somebody holding the user password, and more so.
   *
   * Empty means none was given, and the document is then either unprotected — in which case
   * this returns a copy — or protected, in which case the refusal says so.
   */
  readonly password: string;
}

/** Unlock PDF. */
export const unlockPdf: ToolModule<UnlockPdfOptions> = defineTool<UnlockPdfOptions>({
  id: 'unlock-pdf',
  run: async (
    input: ToolInput,
    options: UnlockPdfOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => runUnlockPdf(input, options, ctx),
});

/**
 * The same tool with the engine loader exposed, for tests.
 *
 * Not exported from the package, for the reason `runProtectPdf` is not: a caller able to supply
 * its own engine loader could supply one that uploads. The suite imports this module directly,
 * and it is also how the suite counts invocations to prove the "one password, one attempt"
 * property above.
 */
export async function runUnlockPdf(
  input: ToolInput,
  options: UnlockPdfOptions,
  ctx: ToolContext,
  load?: QpdfLoader,
): Promise<ToolOutput> {
  const source = singleQpdfSource(input);
  const supplied = options.password.length > 0;

  ctx.onProgress({ determinacy: 'indeterminate', stage: 'load' });

  const outcome = await invokeQpdf(
    [
      // Omitted entirely when there is none, rather than sent as an empty value. The two are
      // different questions to the engine, and the difference decides which of the two password
      // kinds the user is told about.
      ...(supplied ? [`--password=${options.password}`] : []),
      '--decrypt',
      '--',
      QPDF_INPUT,
      QPDF_OUTPUT,
    ],
    source.bytes,
    ctx,
    // One invocation. There is no second call anywhere in this function and no loop around
    // this one — see the heading, and `unlock-pdf.test.ts`, which counts.
    load,
  );

  ctx.signal.throwIfAborted();

  if (!qpdfSucceeded(outcome) || outcome.output === undefined) {
    // `PasswordIncorrect` when a password was given and `PasswordRequired` when none was: qpdf
    // says "invalid password" for both, and they are different sentences to the user (UI-10).
    // Neither carries an attempt count, because there are no attempts.
    throwToolError(classifyQpdfFailure(outcome, { passwordSupplied: supplied }));
  }

  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });

  return {
    documents: [
      {
        suggestedName: derivedName(stemOf(source.name, source.format), ['unlocked'], 'pdf'),
        bytes: asFileContent(outcome.output),
        format: 'pdf',
      },
    ],
  };
}
