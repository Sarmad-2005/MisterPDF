/**
 * Protect PDF — FR-116.
 *
 * Encrypt a document with AES-256, with a user password, an owner password and permission
 * flags. A tool is `(buffers, options) => buffers` (INV-1).
 *
 * ## Why this is the first tool not built on pdf-lib
 *
 * pdf-lib cannot encrypt at all, and could not do AES-256 if it could: it has no writer for the
 * `/Encrypt` dictionary and no AES implementation. FR-116 and FR-117 name AES-256 specifically,
 * so the capability goes to qpdf, which is what the stack table in `CLAUDE.md` already said and
 * what `packages/engines`' reasoning anticipates — engine choice is per tool, not global.
 *
 * The engine is reached through one dynamic import (`../qpdf/program.ts`) and lands in a chunk
 * of its own, so the routes that do not need 355KB of WebAssembly do not ship it. That is
 * FR-501 by where the code lives, and `apps/web/src/bundle.test.ts` asserts it against the
 * built output rather than against this paragraph.
 *
 * ## AES-256 is not a choice this tool offers
 *
 * qpdf will also write 128-bit RC4 and 40-bit RC4, and a `keyLength` option would look like
 * completeness. It would be a control whose only non-default value is weaker: RC4 is broken,
 * 40-bit is trivially recoverable, and the reason either still exists is compatibility with
 * readers from before 2008. FR-116 says AES-256 and the specification is right — a document
 * tool that offers the user a way to encrypt their contract badly has done them no favours.
 *
 * ## Two passwords, and what happens when only one is given
 *
 * A PDF has a user password, which opens the document, and an owner password, which opens it
 * *and* lifts the permission restrictions. FR-116 asks for both.
 *
 * Giving only a user password is the common case — "put a password on this" — and it has a trap
 * in it. With AES-256, a document with a user password and an *empty* owner password can be
 * opened by anybody, because an empty owner password is still a valid owner password: qpdf
 * refuses the combination outright and tells you to pass `--allow-insecure` if you really mean
 * it (measured, not read). So an omitted owner password becomes the user password, which is
 * what every other tool does and what the person asking for "a password" means. The permission
 * flags are then advisory rather than enforced, since whoever can open the document holds the
 * owner password too — the route says so (UI-10).
 *
 * Giving only an owner password is the other legitimate shape: anybody may open the document and
 * the restrictions apply. That combination is passed through as it stands.
 *
 * ## The one input this refuses that it would rather not
 *
 * A password beginning with `-`. qpdf 11.0.0 takes the two passwords as positional arguments
 * after `--encrypt`, and its parser treats any token starting with a dash as an option wherever
 * it appears: `--encrypt --secret owner 256 --` fails with "unrecognized argument". Measured,
 * including through qpdf's `@argfile` form, which preserves the token intact and does not help.
 * qpdf 11.7 added `--user-password=` and `--owner-password=`, which have no such problem, so
 * this restriction is a property of the pinned engine rather than of the format or of this tool
 * — and it is written here so that whoever raises the engine version can delete it.
 *
 * It is refused rather than silently altered. A tool that quietly changed a user's password
 * would produce a document they cannot open.
 *
 * > FR-100, FR-116, FR-501, INV-1, INV-2, INV-6, UI-04, UI-10, HW-02, DC-06, FR-601
 */

import {
  asFileContent,
  createError,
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
import { permissionArguments, type DocumentPermissions } from './permissions.js';

export type { DocumentPermissions } from './permissions.js';
export { ALL_PERMITTED } from './permissions.js';

/**
 * The key length, fixed. See the heading for why it is not an option.
 *
 * Not a configurable value in the INV-4 sense either: it is what FR-116 specifies, in the same
 * way `%PDF-` is what ISO 32000-1 specifies.
 */
const AES_256 = '256'; // config-exempt: the key length FR-116 names, ISO 32000-2 7.6.4.3

/** What protecting can be told. */
export interface ProtectPdfOptions {
  /**
   * The password that opens the document. Empty means anybody may open it, and the owner
   * password is then what the restrictions are enforced against.
   */
  readonly userPassword: string;
  /**
   * The password that lifts the restrictions. Empty means "the same as the user password" —
   * see the heading for why it cannot simply be left empty.
   */
  readonly ownerPassword: string;
  /** What the recipient may still do. Every flag required; see `permissions.ts`. */
  readonly permissions: DocumentPermissions;
}

/**
 * Whether qpdf 11.0.0 can carry this password.
 *
 * Exported because the interface greys out the action rather than letting someone fill a form
 * and meet a refusal (UI-10), and because a rule stated in two places is a rule that disagrees
 * with itself. The route and the tool ask the same function.
 */
export function passwordIsUsable(password: string): boolean {
  return !password.startsWith('-');
}

/** Protect PDF. */
export const protectPdf: ToolModule<ProtectPdfOptions> = defineTool<ProtectPdfOptions>({
  id: 'protect-pdf',
  run: async (
    input: ToolInput,
    options: ProtectPdfOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => runProtectPdf(input, options, ctx),
});

/**
 * The same tool with the engine loader exposed, for tests.
 *
 * Not exported from the package, for the reason `runPdfToJpg` is not: `index.ts` exports
 * `protectPdf`, and a caller that could supply its own engine loader could supply one that
 * uploads. The suite imports this module directly.
 *
 * The loader is how a suite drives the *real* qpdf under Node — see `../testing/qpdf.ts`. It is
 * not a stub: the only thing it replaces is how the WebAssembly arrives.
 */
export async function runProtectPdf(
  input: ToolInput,
  options: ProtectPdfOptions,
  ctx: ToolContext,
  load?: QpdfLoader,
): Promise<ToolOutput> {
  const source = singleQpdfSource(input);

  const userPassword = options.userPassword;
  // An empty owner password with AES-256 is a document anybody can open. See the heading.
  const ownerPassword =
    options.ownerPassword.length > 0 ? options.ownerPassword : userPassword;

  // A run that protects nothing is a button that appears to work. Not an engine failure and not
  // a format problem: the user has not finished filling the form, which for a programmatic
  // caller (FR-601) is an invalid request rather than a state.
  if (userPassword.length === 0 && ownerPassword.length === 0) {
    throwToolError(createError('InvalidInput', { expectation: 'text-value' }));
  }

  if (!passwordIsUsable(userPassword) || !passwordIsUsable(ownerPassword)) {
    throwToolError(createError('InvalidInput', { expectation: 'text-value' }));
  }

  ctx.onProgress({ determinacy: 'indeterminate', stage: 'load' });

  const outcome = await invokeQpdf(
    [
      '--encrypt',
      userPassword,
      ownerPassword,
      AES_256,
      ...permissionArguments(options.permissions),
      // Terminates the encryption options. qpdf requires it and names it when it is missing,
      // which is how the leading-dash problem above announces itself.
      '--',
      QPDF_INPUT,
      QPDF_OUTPUT,
    ],
    source.bytes,
    ctx,
    load,
  );

  ctx.signal.throwIfAborted();

  if (!qpdfSucceeded(outcome) || outcome.output === undefined) {
    // No password was supplied to *read* with, so `invalid password` here means the input was
    // already protected — and "unlock it first" is the corrective action, not "try again".
    throwToolError(classifyQpdfFailure(outcome, { passwordSupplied: false }));
  }

  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });

  return {
    documents: [
      {
        suggestedName: derivedName(stemOf(source.name, source.format), ['protected'], 'pdf'),
        bytes: asFileContent(outcome.output),
        format: 'pdf',
      },
    ],
  };
}
