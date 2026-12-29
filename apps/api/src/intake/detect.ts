/**
 * What a file is, from its bytes — FR-220, SEC-03.
 *
 * Never from its name and never from the type the client declared: both are the client's
 * claims, and an upload is untrusted input. Each format is recognised by what its
 * specification says the file begins with, and the container formats by what is inside the
 * container, read structurally rather than guessed from a substring.
 */

import type { FormatId } from '@misterpdf/core';

import { CFB_SIGNATURE, cfbContent } from './cfb.js';
import { isZip, zipEntries } from './zip.js';

export type Detection =
  | { readonly kind: 'format'; readonly format: FormatId }
  | { readonly kind: 'encrypted-office' }
  | { readonly kind: 'unknown' };

/** ISO 32000-1, 7.5.2: the header may follow up to 1024 bytes of anything. */
const PDF_HEADER = Buffer.from('%PDF-', 'latin1'); // config-exempt: format constant, ISO 32000-1
const PDF_HEADER_WINDOW = 1_024; // config-exempt: format constant, ISO 32000-1 Annex H
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const RTF_SIGNATURE = Buffer.from('{\\rtf', 'latin1');
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const ODF_MIMETYPE_PREFIX = 'application/vnd.oasis.opendocument.';
const ARCHIVE_ENTRY_LIMIT = 100_000; // config-exempt: detection reads names only; the real limit is applied by inspection

const format = (id: FormatId): Detection => ({ kind: 'format', format: id });
const UNKNOWN: Detection = { kind: 'unknown' };

/** Which package a ZIP is, from its entry names and, for OpenDocument, its `mimetype` entry. */
function packageFormat(bytes: Buffer): Detection {
  let names: string[];
  try {
    names = zipEntries(bytes, ARCHIVE_ENTRY_LIMIT).map((entry) => entry.name);
  } catch {
    return UNKNOWN;
  }
  if (names.includes('[Content_Types].xml')) {
    if (names.includes('word/document.xml')) return format('docx');
    if (names.includes('xl/workbook.xml')) return format('xlsx');
    if (names.includes('ppt/presentation.xml')) return format('pptx');
  }
  // OpenDocument requires `mimetype` as the first entry, stored uncompressed, so its
  // contents follow its 30-byte local header and its name at a fixed place.
  if (names[0] === 'mimetype' && bytes.readUInt16LE(8) === 0) {
    const start = 30 + bytes.readUInt16LE(26) + bytes.readUInt16LE(28);
    const declared = bytes.subarray(start, start + bytes.readUInt32LE(18)).toString('latin1');
    if (declared === `${ODF_MIMETYPE_PREFIX}text`) return format('odt');
    if (declared === `${ODF_MIMETYPE_PREFIX}spreadsheet`) return format('ods');
    if (declared === `${ODF_MIMETYPE_PREFIX}presentation`) return format('odp');
  }
  return format('zip');
}

/** Text: valid UTF-8 with no control characters but the ones text uses. */
function textFormat(bytes: Buffer): Detection {
  const body = bytes.subarray(0, 3).equals(UTF8_BOM) ? bytes.subarray(3) : bytes;
  if (body.length === 0) return UNKNOWN;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return UNKNOWN;
  }
  // eslint-disable-next-line no-control-regex -- the point is to find control characters
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text)) return UNKNOWN;
  const start = text.trimStart().slice(0, 32).toLowerCase();
  if (start.startsWith('<!doctype html') || start.startsWith('<html')) return format('html');
  return format('txt');
}

export function detectFormat(bytes: Buffer): Detection {
  if (bytes.subarray(0, PDF_HEADER_WINDOW + PDF_HEADER.length).includes(PDF_HEADER)) return format('pdf');
  if (isZip(bytes)) return packageFormat(bytes);
  if (bytes.subarray(0, 8).equals(CFB_SIGNATURE)) {
    const content = cfbContent(bytes);
    if (content === 'encrypted-package') return { kind: 'encrypted-office' };
    return content === 'unknown' ? UNKNOWN : format(content);
  }
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return format('png');
  if (bytes.subarray(0, 3).equals(JPEG_SIGNATURE)) return format('jpg');
  if (bytes.subarray(0, RTF_SIGNATURE.length).equals(RTF_SIGNATURE)) return format('rtf');
  return textFormat(bytes);
}
