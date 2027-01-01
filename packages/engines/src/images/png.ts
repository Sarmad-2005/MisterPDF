/**
 * Raw pixels as a PNG — FR-208.
 *
 * Pure: no program, no engine. Outside `qpdf/` because a fake recogniser needs a picture to
 * hand over too, and the fakes may reach nothing that can start a program
 * (`inv-2-fakes-start-nothing`).
 */

import { deflateSync } from 'node:zlib';

/** Samples as a PDF image stream and a PNG both store them: grey or RGB, 1 or 8 bits. */
export interface PixelEncoding {
  readonly kind: 'pixels';
  readonly channels: 1 | 3;
  readonly bitsPerComponent: 1 | 8;
}

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); // config-exempt: format constant, ISO/IEC 15948
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * A picture's pixels as a PNG, with its resolution recorded so the recogniser knows its size.
 *
 * PDF and PNG agree about the samples for every encoding here — rows top to bottom,
 * samples packed high bit first, and for 1-bit grey, 0 as black — so the rows are copied as
 * they are, each behind PNG's "no filter" byte. Returns `undefined` for pixel data shorter than
 * its dimensions say, which is a damaged stream rather than a picture.
 */
export function pngOf(
  pixels: Uint8Array,
  width: number,
  height: number,
  encoding: PixelEncoding,
  dotsPerInch: number,
): Uint8Array | undefined {
  const rowBytes = Math.ceil((width * encoding.channels * encoding.bitsPerComponent) / 8);
  if (pixels.length < rowBytes * height) return undefined;
  const raw = new Uint8Array((rowBytes + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw.set(pixels.subarray(row * rowBytes, (row + 1) * rowBytes), row * (rowBytes + 1) + 1);
  }
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = encoding.bitsPerComponent;
  header[9] = encoding.channels === 3 ? 2 : 0;
  const physical = new Uint8Array(9);
  const physicalView = new DataView(physical.buffer);
  const perMetre = Math.round(dotsPerInch / 0.0254);
  physicalView.setUint32(0, perMetre);
  physicalView.setUint32(4, perMetre);
  physical[8] = 1;
  const parts = [PNG_SIGNATURE, chunk('IHDR', header), chunk('pHYs', physical), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
