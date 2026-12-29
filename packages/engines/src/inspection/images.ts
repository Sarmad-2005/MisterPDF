/**
 * Which picture format some bytes are, by signature — SEC-03.
 *
 * The OCR request declares a format; the bytes are checked against it before an image
 * library parses them, because image decoders are the other family of parsers with a
 * history of memory-safety failures on hostile input, and the cheapest defence is not to
 * hand one a file it was not built for.
 */

/** PNG signature. ISO/IEC 15948, 5.2. */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const; // config-exempt: format constant, ISO/IEC 15948

/** JPEG start-of-image marker and the first byte of the next marker. ISO/IEC 10918-1. */
const JPEG = [0xff, 0xd8, 0xff] as const; // config-exempt: format constant, ISO/IEC 10918-1

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  signature.every((byte, index) => bytes[index] === byte);

/** The page-image formats recognised, by the names `FormatId` uses for them. */
export type ImageSignature = 'png' | 'jpg';

export function imageFormatOf(bytes: Uint8Array): ImageSignature | undefined {
  if (startsWith(bytes, PNG)) return 'png';
  if (startsWith(bytes, JPEG)) return 'jpg';
  return undefined;
}
