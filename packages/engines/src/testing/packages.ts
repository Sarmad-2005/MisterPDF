/**
 * Reading an office package a conversion produced, for suites that check what is in it.
 *
 * Not a general ZIP reader: the packages are the engine's own output, a few parts, no ZIP64.
 */

import { inflateRawSync } from 'node:zlib';

/** The parts of a ZIP package, by name, each inflated, with each entry's DOS time and date. */
export function packageParts(bytes: Uint8Array): Map<string, { readonly content: Buffer; readonly time: number; readonly date: number }> {
  const buffer = Buffer.from(bytes);
  let end = buffer.length - 22;
  while (end > 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  const parts = new Map<string, { readonly content: Buffer; readonly time: number; readonly date: number }>();
  let at = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < buffer.readUInt16LE(end + 10); index += 1) {
    const method = buffer.readUInt16LE(at + 10);
    const compressed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const local = buffer.readUInt32LE(at + 42);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + compressed);
    parts.set(name, {
      content: method === 0 ? Buffer.from(data) : inflateRawSync(data),
      time: buffer.readUInt16LE(local + 10),
      date: buffer.readUInt16LE(local + 12),
    });
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return parts;
}

/** The parts that describe the package rather than hold the document: where an engine stamps itself. */
export const DESCRIBING_PARTS = /^docProps\/|(^|\/)theme\/theme\d*\.xml$/;
