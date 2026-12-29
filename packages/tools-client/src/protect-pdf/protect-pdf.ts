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
 * so this tool asks the PDF structure capability (`../engines/structure/capability.ts`), which
 * is what the stack table in `CLAUDE.md` already said — engine choice is per tool, not global.
 * Which engine serves the capability, and its command line, are that directory's business and
 * appear nowhere here (INV-2).
 *
 * The engine is reached through one dynamic import inside that boundary and lands in a chunk of
 * its own, so the routes that do not need 355KB of WebAssembly do not ship it. That is FR-501 by
 * where the code lives, and `apps/web/src/bundle.test.ts` asserts it against the built output
 * rather than against this paragraph.
 *
 * ## AES-256 is not a choice this tool offers
 *
 * The engine will also write 128-bit RC4 and 40-bit RC4, and a `keyLength` option would look like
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
 * opened by anybody, because an empty owner password is still a valid owner password: the
 * engine refuses the combination outright unless told the result may be insecure (measured,
 * not read). So an omitted owner password becomes the user password, which is
 * what every other tool does and what the person asking for "a password" means. The permission
 * flags are then advisory rather than enforced, since whoever can open the document holds the
 * owner password too — the route says so (UI-10).
 *
 * Giving only an owner password is the other legitimate shape: anybody may open the document and
 * the restrictions apply. That combination is passed through as it stands.
 *
 * ## The one input this refuses that it would rather not
 *
 * A password beginning with `-`, which the pinned engine cannot carry when encrypting. Why, and
 * what version removes the limit, is written beside `canCarryPassword` in the capability: it is
 * a property of the engine rather than of the format or of this tool, so it lives inside the
 * boundary and whoever raises the engine version deletes it there.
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

import {
  canCarryPassword,
  encryptDocument,
  singleStructureSource,
  type StructureEngineLoader,
} from '../engines/structure/capability.js';
import type { DocumentPermissions } from './permissions.js';

export type { DocumentPermissions } from './permissions.js';
export { ALL_PERMITTED } from './permissions.js';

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
 * Whether the engine can carry this password. See `canCarryPassword` for why some cannot.
 *
 * Exported because the interface greys out the action rather than letting someone fill a form
 * and meet a refusal (UI-10), and because a rule stated in two places is a rule that disagrees
 * with itself. The route and the tool ask the same function.
 */
export function passwordIsUsable(password: string): boolean {
  return canCarryPassword(password);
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
 * The loader is how a suite drives the *real* engine under Node — see
 * `../testing/engines/structure.ts`. It is not a stub: the only thing it replaces is how the
 * WebAssembly arrives.
 */
export async function runProtectPdf(
  input: ToolInput,
  options: ProtectPdfOptions,
  ctx: ToolContext,
  load?: StructureEngineLoader,
): Promise<ToolOutput> {
  const source = singleStructureSource(input);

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

  const encrypted = await encryptDocument(
    source.bytes,
    { userPassword, ownerPassword, permissions: options.permissions },
    ctx,
    load,
  );

  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });

  return {
    documents: [
      {
        suggestedName: derivedName(stemOf(source.name, source.format), ['protected'], 'pdf'),
        bytes: asFileContent(encrypted),
        format: 'pdf',
      },
    ],
  };
}
