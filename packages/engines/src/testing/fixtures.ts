/**
 * Fixture documents for the engine suites, built in code.
 *
 * Built rather than checked in so that every byte of a fixture is explained by the code
 * that made it, and so the package acquires no dependency on a PDF library just to make a
 * test input: these are small enough to write by hand, offsets and all.
 */

import { crc32, deflateSync } from 'node:zlib';

export { onePagePdf } from '../fakes/documents.js';

const encoder = new TextEncoder();

/** Bytes that are plainly not a document of any kind. */
export const NOT_A_DOCUMENT = encoder.encode('this is not a pdf, an image or anything else\n');

/** A PDF header followed by nothing a parser can recover a document from. */
export const TRUNCATED_PDF = encoder.encode('%PDF-1.7\n1 0 obj\n<< /Type /Cat');

/** The start of a PDF that declares encryption in its trailer, enough for a byte check. */
export const ENCRYPTED_MARKER_PDF = encoder.encode(
  '%PDF-1.7\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 2 0 R >>\n%%EOF\n',
);

/** The compound-document signature that a password-protected `.docx` starts with. */
export const COMPOUND_FILE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);

/** The PNG signature and nothing after it: the right format, undecodable. */
export const PNG_SIGNATURE_ONLY = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Does this look like a PDF? */
export const isPdf = (bytes: Uint8Array): boolean =>
  new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';

/** Does this look like a ZIP, which is what every Office Open XML document is? */
export const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b;

/** A PNG chunk: length, type, data, CRC over type and data. ISO/IEC 15948, 5.3. */
function chunk(type: string, data: Uint8Array): Buffer {
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, check]);
}

/** An 8-bit greyscale PNG, white except where `ink(x, y)` says black. */
export function greyscalePng(width: number, height: number, ink: (x: number, y: number) => boolean): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(0, 9); // colour type: greyscale
  const rows: number[] = [];
  for (let y = 0; y < height; y += 1) {
    rows.push(0); // filter: none
    for (let x = 0; x < width; x += 1) rows.push(ink(x, y) ? 0 : 255);
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(Buffer.from(rows))),
      chunk('IEND', new Uint8Array()),
    ]),
  );
}

/** A 5 by 7 bitmap font, just the letters `textPng` needs. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/**
 * A page image of capital letters in a blocky bitmap face, large and high-contrast, which
 * is about the easiest thing an OCR engine is ever shown.
 */
export function textPng(text: string): Uint8Array {
  const scale = 8;
  const margin = 40;
  const advance = 6 * scale;
  const width = margin * 2 + advance * text.length;
  const height = margin * 2 + 7 * scale;
  return greyscalePng(width, height, (x, y) => {
    const column = Math.floor((x - margin) / advance);
    const glyph = GLYPHS[text[column] ?? ' '];
    if (glyph === undefined || x < margin || y < margin) return false;
    const gx = Math.floor(((x - margin) % advance) / scale);
    const gy = Math.floor((y - margin) / scale);
    return glyph[gy]?.[gx] === '1';
  });
}

/** A blank white page image. */
export const blankPng = (): Uint8Array => greyscalePng(200, 100, () => false);
