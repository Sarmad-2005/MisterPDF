/**
 * The PDF structure capability, as the client tools reach it — FR-116, FR-117, INV-2, DC-10.
 *
 * `packages/engines` is the server tier's engine boundary and cannot be the browser's:
 * `packages/tools-client` may import only `packages/core` and `packages/archive` (INV-1), and an
 * engine adapter that spawns binaries has no business in a worker. So the client tier keeps its
 * own boundary in the same shape, here under `src/engines/`: everything that knows which engine
 * does the work — its package, its command line, its exit statuses, its wording — lives inside
 * this directory, and the tools that use it name a capability. Protect asks for a document to be
 * encrypted, Unlock for one to be decrypted; neither says how. `inv-2-client-engine-boundary` in
 * `.dependency-cruiser.cjs` holds the package import here, and replacing the engine is a change
 * to this directory and nothing that calls it.
 *
 * The engine behind it is qpdf 11.0.0, compiled to WebAssembly. Its command-line vocabulary is
 * written once, below, rather than in each tool.
 */

import { throwToolError, type ToolContext } from '@misterpdf/core';

import { classifyQpdfFailure, qpdfSucceeded } from './errors.js';
import { invokeQpdf, QPDF_INPUT, QPDF_OUTPUT, type QpdfInvoke, type QpdfLoader } from './program.js';

export { singleStructureSource } from './source.js';

/**
 * How the structure engine is obtained. The browser's loader is the default everywhere; the
 * suites pass the Node-capable one from `testing/engines/structure.ts`, which runs the same
 * engine and replaces only how its WebAssembly arrives.
 */
export type StructureEngineLoader = QpdfLoader;

/** One single-shot invocation of the engine, for suites that count invocations. */
export type StructureEngineInvoke = QpdfInvoke;

/**
 * The four permissions a person decides about. The tool's `DocumentPermissions` has this shape
 * and says why there are four (`protect-pdf/permissions.ts`); this is the engine's side of it,
 * declared here so the boundary imports nothing from a tool.
 */
export interface EncryptionPermissions {
  readonly printing: boolean;
  readonly copying: boolean;
  readonly modifying: boolean;
  readonly annotating: boolean;
}

/** What encrypting needs: both passwords, resolved, and the permissions. */
export interface EncryptionRequest {
  readonly userPassword: string;
  readonly ownerPassword: string;
  readonly permissions: EncryptionPermissions;
}

/**
 * The key length, fixed. Not a configurable value in the INV-4 sense: it is what FR-116
 * specifies, in the way `%PDF-` is what ISO 32000-1 specifies.
 */
const AES_256 = '256'; // config-exempt: the key length FR-116 names, ISO 32000-2 7.6.4.3

/**
 * Whether the engine can carry this password when encrypting.
 *
 * qpdf 11.0.0 takes the two passwords as positional arguments after `--encrypt`, and its parser
 * treats any token starting with a dash as an option wherever it appears: `--encrypt --secret
 * owner 256 --` fails with "unrecognized argument". Measured, including through the `@argfile`
 * form, which preserves the token intact and does not help. qpdf 11.7 added `--user-password=`
 * and `--owner-password=`, which have no such problem, so this restriction is a property of the
 * pinned engine rather than of the format or of any tool — and it is written here, inside the
 * boundary, so that whoever raises the engine version deletes it in one place.
 *
 * Decryption has no such limit: it takes the password as `--password=<value>`, one argument
 * however it is spelled.
 */
export function canCarryPassword(password: string): boolean {
  return !password.startsWith('-');
}

/**
 * The engine options that express one set of permissions.
 *
 * Every flag is emitted, including the permissive value, rather than only the restrictions:
 * leaving one out would rely on the engine's default for that bit, a second place the answer
 * lives and the one that changes between versions without anybody noticing.
 *
 * The fine-grained flags rather than `--modify=all|annotate|form|assembly|none`, because the
 * shorthand sets several bits at once and combining it with the finer flags makes the result
 * depend on the order the options appear in. The fine-grained flags compose without an ordering
 * rule, so a reader can see which bit each decision sets.
 */
export function permissionArguments(permissions: EncryptionPermissions): readonly string[] {
  const yesNo = (allowed: boolean): string => (allowed ? 'y' : 'n');

  return [
    // `full` and `none` are the only values worth offering: `low` permits a degraded-quality
    // print, which is a 1990s photocopier deterrent no reader honours usefully today.
    `--print=${permissions.printing ? 'full' : 'none'}`,
    `--extract=${yesNo(permissions.copying)}`,
    `--modify-other=${yesNo(permissions.modifying)}`,
    // Assembly and form filling travel with modification — `protect-pdf/permissions.ts` says
    // why they are not separate questions.
    `--assemble=${yesNo(permissions.modifying)}`,
    `--form=${yesNo(permissions.modifying)}`,
    `--annotate=${yesNo(permissions.annotating)}`,
    // Never restricted, whatever else is: this is the bit that stops a screen reader (UI-07).
    '--accessibility=y',
  ];
}

/**
 * Encrypt a document with AES-256, or refuse with a kind from the taxonomy.
 *
 * The caller resolves the passwords — which may be empty, which must match — and checks them
 * with `canCarryPassword`; this states them to the engine. No password is supplied to *read*
 * with, so a refusal for a password here means the input was already protected, and "unlock it
 * first" is the corrective action.
 */
export async function encryptDocument(
  document: Uint8Array,
  request: EncryptionRequest,
  ctx: ToolContext,
  load?: StructureEngineLoader,
): Promise<Uint8Array> {
  const outcome = await invokeQpdf(
    [
      '--encrypt',
      request.userPassword,
      request.ownerPassword,
      AES_256,
      ...permissionArguments(request.permissions),
      // Terminates the encryption options. qpdf requires it and names it when it is missing,
      // which is how the leading-dash problem above announces itself.
      '--',
      QPDF_INPUT,
      QPDF_OUTPUT,
    ],
    document,
    ctx,
    load,
  );

  ctx.signal.throwIfAborted();

  if (!qpdfSucceeded(outcome) || outcome.output === undefined) {
    throwToolError(classifyQpdfFailure(outcome, { passwordSupplied: false }));
  }
  return outcome.output;
}

/**
 * Remove a document's encryption with the password given, in exactly one invocation, or refuse.
 *
 * An empty password is omitted rather than sent as an empty value: the two are different
 * questions to the engine, and the difference decides which of the two password kinds the user
 * is told about — `PasswordRequired` when none was given, `PasswordIncorrect` when one was. The
 * engine says "invalid password" for both. An unencrypted document comes back as a copy.
 */
export async function decryptDocument(
  document: Uint8Array,
  password: string,
  ctx: ToolContext,
  load?: StructureEngineLoader,
): Promise<Uint8Array> {
  const supplied = password.length > 0;
  const outcome = await invokeQpdf(
    [...(supplied ? [`--password=${password}`] : []), '--decrypt', '--', QPDF_INPUT, QPDF_OUTPUT],
    document,
    ctx,
    load,
  );

  ctx.signal.throwIfAborted();

  if (!qpdfSucceeded(outcome) || outcome.output === undefined) {
    throwToolError(classifyQpdfFailure(outcome, { passwordSupplied: supplied }));
  }
  return outcome.output;
}
