/**
 * What kind of file is this, by looking at it — FR-220.
 *
 * Content inspection, not the extension and not the browser's declared MIME type. Both of
 * those are claims made by whoever produced the file: a `.pdf` extension on a photograph is
 * an ordinary mistake, and `application/pdf` from a file picker is a guess the operating
 * system made from the same extension.
 *
 * FR-220 writes this requirement against the server tier, where it is also a security
 * control. Here the stake is smaller and the reason is UI-10: a file rejected for being the
 * wrong kind should be told what kind it is, and that answer has to come from the bytes.
 *
 * ## Why only three formats
 *
 * PDF, because it is what the tools accept. PNG and JPEG, because a photograph is the file
 * people actually drag onto a PDF tool by mistake, and "this tool can't work with JPEG
 * image files" is a message someone can act on where "we couldn't tell what kind of file
 * this is" is not.
 *
 * Everything else is `'unknown'`, deliberately, including the Office formats. Those are ZIP
 * containers, and telling them apart means reading the archive's central directory — real
 * work, for a rejection message, on the main thread. Reporting a Word document as a ZIP
 * archive would be worse than saying nothing: it is technically true and completely
 * unhelpful. The catalogue has its own text for the unknown case for this reason.
 */

import type { FormatId } from '@misterpdf/core';

/**
 * How far into the file to look for a PDF header.
 *
 * A PDF's `%PDF-` marker is supposed to be at offset zero. Readers in practice tolerate
 * junk in front of it — a stray byte-order mark, a mail gateway's banner — and a file every
 * other reader opens should not be refused here. Acrobat's own tolerance is about a
 * kilobyte, which is where this comes from.
 */
const HEADER_SEARCH_BYTES = 1024; // config-exempt: format tolerance, matches reader behaviour

/** The bytes each format begins with. */
const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // config-exempt: '%PDF-', ISO 32000-1
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const; // config-exempt: PNG signature, RFC 2083
const JPEG_HEADER = [0xff, 0xd8, 0xff] as const; // config-exempt: JPEG SOI marker, ISO/IEC 10918

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

/** Is `signature` present within the first `limit` bytes? */
function containsAt(bytes: Uint8Array, signature: readonly number[], limit: number): boolean {
  const end = Math.min(bytes.length, limit) - signature.length;
  for (let offset = 0; offset <= end; offset += 1) {
    if (signature.every((byte, index) => bytes[offset + index] === byte)) return true;
  }
  return false;
}

/**
 * Identify a file from its opening bytes.
 *
 * Takes only the head of the file. Reading 50MB to look at five bytes would be the one
 * thing on this path that scales with file size, and PR-12 allows no main-thread block
 * over 50ms.
 */
export function sniffFormat(head: Uint8Array): FormatId | 'unknown' {
  // The two image signatures are checked at offset zero only. Neither format tolerates a
  // prefix, so searching for them would turn a PDF that happens to contain an embedded
  // JPEG into a JPEG.
  if (startsWith(head, PNG_HEADER)) return 'png';
  if (startsWith(head, JPEG_HEADER)) return 'jpg';
  if (containsAt(head, PDF_HEADER, HEADER_SEARCH_BYTES)) return 'pdf';
  return 'unknown';
}

/** How much of a file `sniffFormat` needs. */
export const SNIFF_BYTES = HEADER_SEARCH_BYTES;
