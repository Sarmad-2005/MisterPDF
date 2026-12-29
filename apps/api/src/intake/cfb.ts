/**
 * Telling the legacy Office formats apart — FR-220.
 *
 * `.doc`, `.xls` and `.ppt` all share one signature: they are Compound File Binary
 * containers ([MS-CFB]), a filesystem inside a file. What distinguishes them is the name of
 * the stream inside, so this reads the container's directory and nothing else. Every chain
 * it follows is bounded by the number of sectors in the file, so a directory that loops
 * cannot hold it.
 *
 * An Office Open XML document encrypted with a password is also a CFB container, holding an
 * `EncryptedPackage` stream; that is reported as needing a password rather than guessed at.
 */

import type { FormatId } from '@misterpdf/core';

export const CFB_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const END_OF_CHAIN = 0xfffffffe; // config-exempt: [MS-CFB] ENDOFCHAIN sector marker
const FREE_OR_SPECIAL = 0xfffffffa; // config-exempt: [MS-CFB] values at or above this are not sector numbers
const HEADER_DIFAT_ENTRIES = 109; // config-exempt: [MS-CFB] DIFAT entries held in the header
const DIRECTORY_ENTRY_BYTES = 128; // config-exempt: [MS-CFB] size of one directory entry

export type CfbContent = FormatId | 'encrypted-package' | 'unknown';

/** Which document a compound file holds, from its stream names. */
export function cfbContent(bytes: Buffer): CfbContent {
  if (bytes.length < 512 || !bytes.subarray(0, 8).equals(CFB_SIGNATURE)) return 'unknown';
  const shift = bytes.readUInt16LE(0x1e);
  if (shift !== 9 && shift !== 12) return 'unknown';
  const sectorSize = 1 << shift;
  const sectorCount = Math.floor((bytes.length - sectorSize) / sectorSize);
  const sector = (index: number): Buffer | undefined => {
    if (index >= sectorCount) return undefined;
    const start = (index + 1) * sectorSize;
    return bytes.subarray(start, start + sectorSize);
  };

  // The FAT's own sectors are listed by the DIFAT: 109 in the header, the rest in a chain.
  const fatSectors: number[] = [];
  for (let index = 0; index < HEADER_DIFAT_ENTRIES; index += 1) {
    const value = bytes.readUInt32LE(0x4c + index * 4);
    if (value < FREE_OR_SPECIAL) fatSectors.push(value);
  }
  let difat = bytes.readUInt32LE(0x44);
  for (let hops = 0; difat < FREE_OR_SPECIAL && hops < sectorCount; hops += 1) {
    const block = sector(difat);
    if (block === undefined) return 'unknown';
    for (let at = 0; at + 4 < block.length; at += 4) {
      const value = block.readUInt32LE(at);
      if (value < FREE_OR_SPECIAL) fatSectors.push(value);
    }
    difat = block.readUInt32LE(block.length - 4);
  }

  const next = (index: number): number | undefined => {
    const perSector = sectorSize / 4;
    const fatSector = fatSectors[Math.floor(index / perSector)];
    if (fatSector === undefined) return undefined;
    return sector(fatSector)?.readUInt32LE((index % perSector) * 4);
  };

  const names: string[] = [];
  let current = bytes.readUInt32LE(0x30);
  for (let hops = 0; current !== END_OF_CHAIN && hops < sectorCount; hops += 1) {
    const block = sector(current);
    if (block === undefined) return 'unknown';
    for (let at = 0; at + DIRECTORY_ENTRY_BYTES <= block.length; at += DIRECTORY_ENTRY_BYTES) {
      const length = block.readUInt16LE(at + 0x40);
      if (length >= 2 && length <= 64) names.push(block.subarray(at, at + length - 2).toString('utf16le'));
    }
    const following = next(current);
    if (following === undefined) return 'unknown';
    current = following;
  }

  if (names.includes('EncryptedPackage')) return 'encrypted-package';
  if (names.includes('WordDocument')) return 'doc';
  if (names.includes('Workbook') || names.includes('Book')) return 'xls';
  if (names.includes('PowerPoint Document')) return 'ppt';
  return 'unknown';
}
