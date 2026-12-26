/**
 * Documents to merge, and documents that cannot be — FR-101.
 *
 * Built rather than collected. A corpus of real PDFs would be better evidence and cannot
 * live in a repository that must not hold file content, so these are generated: each one
 * is the smallest file that exhibits exactly one property a test cares about.
 *
 * The broken ones are the point. Every failure mode below was *measured* against pdf-lib
 * before it was written down — several of them behave differently from how they read. A
 * file that is a PDF header and one line of text loads without complaint and fails later;
 * a truncated PDF merges silently unless `throwOnInvalidObject` is set. Fixtures that
 * assert what the library actually does are the only thing keeping the error classifier
 * honest, because it matches on message text that a version bump can reword.
 */

import { PDFDocument, PDFHexString } from 'pdf-lib';

/**
 * A valid PDF whose pages have the given widths, each 200 points tall.
 *
 * The width is the marker. Merging has to preserve the order the user chose (FR-101), and
 * a page's size is the cheapest property that survives being copied into another document,
 * so a merged file can be read back and its page order checked against the input order.
 */
export async function pdfWithPageWidths(widths: readonly number[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (const width of widths) {
    document.addPage([width, 200]);
  }
  return document.save();
}

/** A valid single-page PDF. */
export async function onePagePdf(width = 300): Promise<Uint8Array> {
  return pdfWithPageWidths([width]);
}

/**
 * A PDF that declares itself encrypted — FR-117, LEG-04.
 *
 * pdf-lib cannot encrypt, so the `/Encrypt` entry is written into the trailer directly.
 * That is enough: `PDFDocument.load` decides a document is encrypted by looking the trailer
 * entry up, which is the same check it performs on a document protected by a real
 * implementation. The dictionary's values are structurally valid and cryptographically
 * meaningless, which is correct for a fixture — the tool refuses the file on the strength
 * of the declaration and never attempts the cipher.
 */
export async function encryptedPdf(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage([200, 200]);
  const encryptionDictionary = document.context.obj({
    Filter: 'Standard',
    V: 1,
    R: 2,
    P: -1,
    O: PDFHexString.of('0'.repeat(64)),
    U: PDFHexString.of('0'.repeat(64)),
  });
  document.context.trailerInfo.Encrypt = document.context.register(encryptionDictionary);
  return document.save();
}

/** Bytes that are not a PDF at all: no header, nothing to parse. */
export function notAPdf(): Uint8Array {
  return new TextEncoder().encode('this file is not a pdf and has no header');
}

/** No bytes whatsoever, which intake should stop and the tool must survive anyway. */
export function emptyBytes(): Uint8Array {
  return new Uint8Array(0);
}

/**
 * A PDF header with nothing usable behind it.
 *
 * Passes a header check, loads without error, and fails when its page tree is walked. The
 * measured failure is a bare `TypeError` from inside pdf-lib rather than any of its own
 * error types, which is the case the phase-based classification exists for.
 */
export function headerOnly(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.7\n');
}

/**
 * A valid PDF cut short.
 *
 * The common real-world damage: an interrupted download or a copy that stopped. The
 * cross-reference table still describes objects that are no longer there.
 */
export async function truncatedPdf(fraction = 0.6): Promise<Uint8Array> {
  const complete = await pdfWithPageWidths([200, 300]);
  return complete.slice(0, Math.floor(complete.length * fraction));
}

/** Read a merged result back, as a reader would, to check what it actually contains. */
export async function pageWidthsOf(bytes: Uint8Array): Promise<number[]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
  return document.getPages().map((page) => Math.round(page.getSize().width));
}
