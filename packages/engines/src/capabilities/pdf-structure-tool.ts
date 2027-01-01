/**
 * Operating on a PDF's structure rather than its content — FR-116, FR-117, FR-210, and the
 * server-side equivalents FR-601 requires.
 *
 * Encrypt, decrypt, repair, linearize. Each takes a document and gives one back; none of
 * them reads or changes what a page says.
 */

import { createError, type ToolError } from '@misterpdf/core';

import type { DocumentProperties } from './document-properties.js';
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
  /**
   * The document with every trace of the software that produced it removed, and nothing
   * else changed (FR-800 to FR-802). For the output of another engine — a conversion
   * engine stamps itself, and its invented dates, into every PDF it writes.
   *
   * Removed: `/Producer`, `/Creator`, `/CreationDate` and `/ModDate` from the document
   * information dictionary; the document's XMP packet, which repeats the dictionary's
   * entries alongside the producer's own and the dates it invented; and any trailer entry
   * ISO 32000 does not define, such as LibreOffice's `/DocChecksum`. Every other entry of
   * the dictionary — the title, author, subject and keywords a conversion carried over
   * from its input — is kept as it is.
   */
  removeProvenance(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
  /**
   * What the document's information dictionary says about the document: title, author,
   * subject, keywords and its two dates (FR-800). Reads and writes nothing else. An entry
   * that is absent, empty or not text is left out, and so is a date that is not a date. A
   * document with no dictionary has no properties, which is not a failure.
   */
  information(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<DocumentProperties>>;
  /**
   * The document's scanned pages, each as the picture it is (FR-208).
   *
   * A scanned page is one with no fonts, drawing a single picture that fills it upright. The
   * picture comes back in a form a recogniser reads: JPEG as it was stored, and raw pixels as
   * PNG. A scan stored in an encoding this engine does not decode — fax, JBIG2, JPEG 2000,
   * a palette — comes back in `undecoded`, placed but without its picture, for a
   * `PageRasterizer` to draw. Everything else — pages with text, drawings, several pictures —
   * is not a scan and is left out, so a document that is already searchable has no scanned
   * pages.
   */
  scannedPages(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<ScannedDocument>>;
  /**
   * The document with a text layer laid over the given pages, and nothing else changed.
   *
   * `layer` has one page per entry of `pages`, in order, each the size and shape of the
   * picture on the page it covers; it is fitted to that page's box. A rotated page gets its
   * layer in the page's own orientation — where the picture is — rather than the orientation
   * it is shown in.
   */
  overlayTextLayer(request: OverlayRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
}

export type PageRotation = 0 | 90 | 180 | 270;

/** Where a scanned page's picture is: which page, how it is turned, how finely it was scanned. */
export interface ScanPlacement {
  /** One-based. */
  readonly pageNumber: number;
  readonly rotate: PageRotation;
  /** The picture's resolution on its page. */
  readonly dotsPerInch: number;
}

export interface ScannedPage extends ScanPlacement {
  readonly image: Uint8Array;
  readonly format: 'jpg' | 'png';
}

export interface ScannedDocument {
  readonly pageCount: number;
  /** Scanned pages, with their pictures. */
  readonly pages: readonly ScannedPage[];
  /** Scanned pages whose picture this engine does not decode, to be drawn by a rasteriser instead. */
  readonly undecoded: readonly ScanPlacement[];
  /** Scanned pages whose picture data is damaged: present, in a known encoding, and not readable. */
  readonly unreadable: number;
}

export interface OverlayRequest {
  readonly document: Uint8Array;
  readonly layer: Uint8Array;
  readonly pages: readonly { readonly pageNumber: number; readonly rotate: PageRotation }[];
}

/** Information dictionary entries that record the producing software or its clock. */
export const PROVENANCE_ENTRIES = ['/Producer', '/Creator', '/CreationDate', '/ModDate'] as const;

/** The trailer entries ISO 32000-1 defines (7.5.5, 7.5.8). Anything else is a producer's own. */
export const STANDARD_TRAILER_ENTRIES = ['/Size', '/Prev', '/Root', '/Encrypt', '/Info', '/ID', '/XRefStm'] as const;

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
