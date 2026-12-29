/**
 * Reading a ZIP container without trusting it — FR-220, SEC-04, SEC-05.
 *
 * Office Open XML and OpenDocument files are ZIP archives. Two things are read from one:
 * the entry names, from the central directory, which is all format detection needs; and
 * every entry's actual contents, inflated against the upload's decompression allowance,
 * which is how a bomb is caught. The sizes an archive declares are never used as limits —
 * they are the attacker's numbers — and the bytes that come out are counted instead.
 *
 * What is refused, and as what:
 *
 *   - **More output than the allowance**, across every entry at every level: a bomb,
 *     `expands-beyond-limit`. This is also what catches entries that overlap in the file
 *     (the "non-recursive" bomb that points many directory entries at one compressed run),
 *     since each is inflated and counted on its own; overlap is refused outright as well.
 *   - **Archives inside archives past the depth limit**: `nesting-too-deep`.
 *   - **More entries than the entry limit**: `expands-beyond-limit` — a directory of a
 *     million empty entries is a bomb aimed at the reader rather than at the disk.
 *   - **A document type declaration in an XML part**: `document-type-declaration`.
 *   - **An encrypted entry**: `PasswordRequired`.
 *   - **A directory that does not add up, or a compression method that is not stored or
 *     deflate**: `CorruptDocument`. The engines that will read these documents support
 *     those two methods and nothing else.
 */

import { createError } from '@misterpdf/core';

import { inflateBounded } from './inflate.js';
import type { Budget, DecompressionLimits } from './limits.js';
import { corrupt, featureRefusal, Refused, type Detected } from './refusal.js';
import { DeclarationScanner, isSvgPart, isXmlPart } from './xml.js';

const LOCAL_HEADER = 0x04034b50; // config-exempt: ZIP local file header signature (APPNOTE 4.3.7)
const CENTRAL_HEADER = 0x02014b50; // config-exempt: ZIP central directory header signature (APPNOTE 4.3.12)
const END_OF_DIRECTORY = 0x06054b50; // config-exempt: ZIP end of central directory signature (APPNOTE 4.3.16)
const ZIP64_EXTRA = 0x0001; // config-exempt: ZIP64 extended information extra field id (APPNOTE 4.5.3)
const ZIP64_MARKER = 0xffffffff; // config-exempt: a 32-bit field deferring to the ZIP64 extra field
const END_RECORD_BYTES = 22; // config-exempt: fixed size of the end of central directory record
const MAX_COMMENT_BYTES = 0xffff; // config-exempt: largest archive comment the format allows
const METHOD_STORED = 0; // config-exempt: ZIP compression method, stored
const METHOD_DEFLATE = 8; // config-exempt: ZIP compression method, deflate
const FLAG_ENCRYPTED = 0x0001; // config-exempt: general purpose bit 0, entry is encrypted

export const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly flags: number;
  readonly compressedSize: number;
  readonly localHeaderOffset: number;
}

const startsWithZip = (bytes: Buffer): boolean =>
  bytes.length >= 4 && bytes.subarray(0, 4).equals(ZIP_SIGNATURE);

export const isZip = startsWithZip;

/** The end of central directory record, searched for backwards past any comment. */
function endOfDirectory(bytes: Buffer): number {
  const earliest = Math.max(0, bytes.length - END_RECORD_BYTES - MAX_COMMENT_BYTES);
  for (let at = bytes.length - END_RECORD_BYTES; at >= earliest; at -= 1) {
    if (bytes.readUInt32LE(at) === END_OF_DIRECTORY) return at;
  }
  throw new Refused(corrupt('header'));
}

/** Sizes from the ZIP64 extra field, for the fields the header deferred to it. */
function zip64Sizes(extra: Buffer, compressed: number, uncompressed: number, offset: number): [number, number] {
  let at = 0;
  while (at + 4 <= extra.length) {
    const id = extra.readUInt16LE(at);
    const size = extra.readUInt16LE(at + 2);
    const body = extra.subarray(at + 4, at + 4 + size);
    if (id === ZIP64_EXTRA) {
      let field = 0;
      const next = (): number => {
        if (field + 8 > body.length) throw new Refused(corrupt('header'));
        const value = Number(body.readBigUInt64LE(field));
        field += 8;
        return value;
      };
      // The fields appear only for the header values that were the marker, in this order.
      const realUncompressed = uncompressed === ZIP64_MARKER ? next() : uncompressed;
      const realCompressed = compressed === ZIP64_MARKER ? next() : compressed;
      const realOffset = offset === ZIP64_MARKER ? next() : offset;
      void realUncompressed;
      return [realCompressed, realOffset];
    }
    at += 4 + size;
  }
  throw new Refused(corrupt('header'));
}

/** The central directory's entries. Refuses an archive whose directory does not add up. */
export function zipEntries(bytes: Buffer, maxEntries: number): ZipEntry[] {
  if (bytes.length < END_RECORD_BYTES) throw new Refused(corrupt('header'));
  const end = endOfDirectory(bytes);
  const count = bytes.readUInt16LE(end + 10);
  const directoryOffset = bytes.readUInt32LE(end + 16);
  if (count > maxEntries) throw new Refused(featureRefusal('zip', 'expands-beyond-limit'));
  if (directoryOffset === ZIP64_MARKER) throw new Refused(featureRefusal('zip', 'expands-beyond-limit'));

  const entries: ZipEntry[] = [];
  let at = directoryOffset;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== CENTRAL_HEADER) throw new Refused(corrupt('header'));
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    let compressedSize = bytes.readUInt32LE(at + 20);
    const uncompressedSize = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    let localHeaderOffset = bytes.readUInt32LE(at + 42);
    const nameStart = at + 46;
    const extraStart = nameStart + nameLength;
    if (extraStart + extraLength + commentLength > bytes.length) throw new Refused(corrupt('header'));
    const name = bytes.subarray(nameStart, extraStart).toString('utf8');
    if (compressedSize === ZIP64_MARKER || localHeaderOffset === ZIP64_MARKER || uncompressedSize === ZIP64_MARKER) {
      [compressedSize, localHeaderOffset] = zip64Sizes(
        bytes.subarray(extraStart, extraStart + extraLength),
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      );
    }
    entries.push({ name, method, flags, compressedSize, localHeaderOffset });
    at = extraStart + extraLength + commentLength;
  }
  return entries;
}

/** Where an entry's compressed data is, from its local header. */
function dataOf(bytes: Buffer, entry: ZipEntry): { readonly start: number; readonly end: number } {
  const at = entry.localHeaderOffset;
  if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== LOCAL_HEADER) throw new Refused(corrupt('header'));
  const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
  const end = start + entry.compressedSize;
  if (end > bytes.length) throw new Refused(corrupt('header'));
  return { start, end };
}

/**
 * Inspect an archive's every entry, at `depth` (the document itself is 1), counting all
 * output against `budget`. Resolves when it passes; throws `Refused` when it does not.
 */
export async function inspectArchive(
  bytes: Buffer,
  format: Detected,
  depth: number,
  limits: DecompressionLimits,
  budget: Budget,
): Promise<void> {
  if (depth > limits.maxArchiveDepth) throw new Refused(featureRefusal(format, 'nesting-too-deep'));
  const entries = zipEntries(bytes, limits.maxArchiveEntries);

  const ranges = entries.map((entry) => ({ entry, ...dataOf(bytes, entry) }));
  const ordered = [...ranges].sort((a, b) => a.entry.localHeaderOffset - b.entry.localHeaderOffset);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    if (previous !== undefined && current !== undefined && current.entry.localHeaderOffset < previous.end) {
      throw new Refused(featureRefusal(format, 'expands-beyond-limit'));
    }
  }

  for (const { entry, start, end } of ranges) {
    if ((entry.flags & FLAG_ENCRYPTED) !== 0) throw new Refused(createError('PasswordRequired', {}));
    const data = bytes.subarray(start, end);
    const scanner = isXmlPart(entry.name)
      ? new DeclarationScanner('any-declaration')
      : isSvgPart(entry.name)
        ? new DeclarationScanner('entity-declaration')
        : undefined;

    let content: Buffer | undefined;
    if (entry.method === METHOD_STORED) {
      if (!budget.spend(data.length)) throw new Refused(featureRefusal(format, 'expands-beyond-limit'));
      scanner?.feed(data);
      content = startsWithZip(data) ? data : undefined;
    } else if (entry.method === METHOD_DEFLATE) {
      const result = await inflateBounded(data, {
        raw: true,
        budget,
        ...(scanner === undefined ? {} : { onChunk: (chunk: Buffer) => scanner.feed(chunk) }),
        keep: startsWithZip,
      });
      if (result.status === 'over-budget') throw new Refused(featureRefusal(format, 'expands-beyond-limit'));
      if (result.status === 'malformed') throw new Refused(corrupt('stream'));
      content = result.kept;
    } else {
      throw new Refused(corrupt('stream'));
    }

    if (scanner?.declared === true) throw new Refused(featureRefusal(format, 'document-type-declaration'));
    if (content !== undefined) await inspectArchive(content, format, depth + 1, limits, budget);
  }
}
