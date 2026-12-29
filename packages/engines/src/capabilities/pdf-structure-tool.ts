/**
 * Operating on a PDF's structure rather than its content — FR-116, FR-117, FR-210, and the
 * server-side equivalents FR-601 requires.
 *
 * Encrypt, decrypt, repair, linearize. Each takes a document and gives one back; none of
 * them reads or changes what a page says.
 */

import { createError, type ToolError } from '@misterpdf/core';

import type { Engine, EngineCall, EngineOutcome } from './engine.js';

/**
 * What a reader of an encrypted document is allowed to do without the permissions
 * password. ISO 32000-1 Table 22, in the granularity a person deciding about their own
 * document thinks in.
 */
export interface DocumentPermissions {
  readonly printing: 'none' | 'low-resolution' | 'full';
  readonly changing: boolean;
  readonly copying: boolean;
  readonly annotating: boolean;
  readonly fillingForms: boolean;
  readonly assembling: boolean;
}

/** Everything permitted, which is what an encryption with only an open password means. */
export const ALL_PERMISSIONS: DocumentPermissions = Object.freeze({
  printing: 'full',
  changing: true,
  copying: true,
  annotating: true,
  fillingForms: true,
  assembling: true,
});

export interface EncryptionRequest {
  readonly document: Uint8Array;
  /**
   * The password needed to open the document. Empty means it opens without one and only
   * the permissions are restricted.
   */
  readonly openPassword: string;
  /**
   * The password that lifts the restrictions. Never empty: an AES-256 document whose
   * permissions password is empty has restrictions anybody can lift, and FR-116 asks for
   * protection rather than the appearance of it.
   */
  readonly permissionsPassword: string;
  readonly permissions: DocumentPermissions;
}

export interface DecryptionRequest {
  readonly document: Uint8Array;
  /**
   * Either password the document was protected with. Empty for a document that opens
   * without one and carries only restrictions.
   */
  readonly password: string;
}

export interface StructureRequest {
  readonly document: Uint8Array;
}

export interface PdfStructureTool extends Engine {
  readonly capability: 'pdf-structure';
  /** AES-256 encryption (FR-116). */
  encrypt(request: EncryptionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
  /** The same document with its encryption removed (FR-117). */
  decrypt(request: DecryptionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
  /**
   * The document with its cross-reference table rebuilt and whatever can be read recovered
   * (FR-210). Fails `CorruptDocument` when nothing can be.
   */
  repair(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
  /** The document rearranged so its first page displays before the rest has arrived. */
  linearize(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
}

/**
 * Characters a password may not contain.
 *
 * Line breaks and NUL, because every structural engine worth having reads a password from
 * a line-oriented file or a C string, and a password that silently became its own first
 * line is a document nobody can open. Refused as `InvalidInput` rather than stripped:
 * changing what a person typed as their password is worse than telling them.
 */
export const PASSWORD_FORBIDDEN = /[\r\n\0]/;

const unexpressible = (): ToolError => createError('InvalidInput', { expectation: 'text-value' });

/** Why an encryption request cannot be run, or `undefined`. Shared by every implementation. */
export function encryptionRefusal(request: EncryptionRequest): ToolError | undefined {
  if (request.permissionsPassword.length === 0) return unexpressible();
  if (PASSWORD_FORBIDDEN.test(request.permissionsPassword) || PASSWORD_FORBIDDEN.test(request.openPassword)) {
    return unexpressible();
  }
  return undefined;
}

/** Why a decryption request cannot be run, or `undefined`. Shared by every implementation. */
export function decryptionRefusal(request: DecryptionRequest): ToolError | undefined {
  return PASSWORD_FORBIDDEN.test(request.password) ? unexpressible() : undefined;
}
