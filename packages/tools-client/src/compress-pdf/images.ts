/**
 * Which images to shrink, how far, and whether the result is kept — FR-115.
 *
 * Every image XObject in the file is considered once, by object, whichever pages use it. An
 * image is changed only when all of these hold, and is otherwise left byte for byte as it was:
 *
 *   - **It is a kind the browser can decode and a JPEG can faithfully hold.** Eight-bit grey or
 *     RGB, stored as a JPEG (`DCTDecode`) or as raw or Flate-compressed samples with no
 *     predictor. CMYK, indexed colour, other bit depths, `/Decode` arrays, stencil masks,
 *     colour-key masks and soft masks with a matte are all left alone: each is a case where the
 *     re-encoded image would not look like the original, and a compressor that changes how a
 *     document looks has failed at the one thing it must not do.
 *   - **It is worth the work.** Smaller than `MIN_IMAGE_BYTES` and the saving cannot matter.
 *   - **The result is smaller** than the original by at least `MIN_SAVING`. A re-encode that
 *     saves nothing still costs a generation of JPEG loss.
 *
 * ## How far an image is reduced
 *
 * To the level's resolution, measured against the **largest page** in the document: an image
 * never needs more pixels than would print the whole of that page at the chosen DPI. Measuring
 * against where each image is actually drawn would reduce small images further, and needs every
 * content stream interpreted to find out — the same interpretation Redact declines to rely on.
 * The page bound is conservative, never wrong: it only ever leaves an image larger than it
 * could have been.
 *
 * ## Soft masks
 *
 * An image's `/SMask` is a separate image and is kept as it is, by reference. ISO 32000-1
 * §11.6.5.3 lets a soft mask's dimensions differ from its image's unless it has a `/Matte`,
 * which is why an image whose mask has one is left alone.
 *
 * > FR-115, CON-03, FR-800
 */

import {
  decodePDFRawStream,
  PDFArray,
  PDFBool,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFDocument,
  type PDFObject,
  type PDFRef,
} from 'pdf-lib';

import type { ImageSource, TargetSize } from './codec.js';

/** Images smaller than this are left alone: there is nothing worth saving in them. */
export const MIN_IMAGE_BYTES = 8 * 1_024; // config-exempt: below the size where a saving registers

/** A re-encoded image is kept only if it is at least this much smaller. */
export const MIN_SAVING = 0.1; // config-exempt: one JPEG generation is not worth less than a tenth

/**
 * The largest raw image decoded into a canvas, in pixels.
 *
 * Safari's canvas area cap, the same figure `raster/dpi.ts` uses for the same reason: past it
 * Safari returns a blank canvas rather than throwing. A raw image past it is left alone. JPEGs
 * are decoded by `createImageBitmap` straight to the target size and are not bound by it.
 */
export const MAX_RAW_PIXELS = 16_777_216; // config-exempt: Safari/iOS canvas area cap, measured

const POINTS_PER_INCH = 72; // config-exempt: ISO 32000-1 user space unit

const NAME = Object.freeze({
  subtype: PDFName.of('Subtype'),
  image: PDFName.of('Image'),
  filter: PDFName.of('Filter'),
  decodeParms: PDFName.of('DecodeParms'),
  dct: PDFName.of('DCTDecode'),
  flate: PDFName.of('FlateDecode'),
  width: PDFName.of('Width'),
  height: PDFName.of('Height'),
  bits: PDFName.of('BitsPerComponent'),
  colourSpace: PDFName.of('ColorSpace'),
  rgb: PDFName.of('DeviceRGB'),
  grey: PDFName.of('DeviceGray'),
  icc: PDFName.of('ICCBased'),
  n: PDFName.of('N'),
  imageMask: PDFName.of('ImageMask'),
  mask: PDFName.of('Mask'),
  decode: PDFName.of('Decode'),
  sMask: PDFName.of('SMask'),
  matte: PDFName.of('Matte'),
  predictor: PDFName.of('Predictor'),
});

/** One image this tool can work on. */
export interface Candidate {
  readonly ref: PDFRef;
  readonly stream: PDFRawStream;
  readonly width: number;
  readonly height: number;
  readonly components: 1 | 3;
  readonly encoding: 'jpeg' | 'flate' | 'none';
}

function numberOf(dict: PDFDict, key: PDFName): number | undefined {
  const value = dict.lookup(key);
  return value instanceof PDFNumber ? value.asNumber() : undefined;
}

/** How many colour components a colour space has, if it is one this tool handles. */
function componentsOf(space: PDFObject | undefined): 1 | 3 | undefined {
  if (space === NAME.rgb) return 3;
  if (space === NAME.grey) return 1;
  if (space instanceof PDFArray && space.size() === 2 && space.lookup(0) === NAME.icc) {
    const profile = space.lookup(1);
    const dict = profile instanceof PDFRawStream ? profile.dict : undefined;
    const n = dict === undefined ? undefined : numberOf(dict, NAME.n);
    if (n === 3) return 3;
    if (n === 1) return 1;
  }
  return undefined;
}

/** The single filter on a stream, `'none'` for none, `undefined` for a chain or another kind. */
function encodingOf(dict: PDFDict): Candidate['encoding'] | undefined {
  const filter = dict.lookup(NAME.filter);
  const only = filter instanceof PDFArray ? (filter.size() === 1 ? filter.lookup(0) : undefined) : filter;
  if (filter === undefined) return 'none';
  if (only === NAME.dct) return 'jpeg';
  if (only === NAME.flate) {
    const parms = dict.lookup(NAME.decodeParms);
    const predictor = parms instanceof PDFDict ? numberOf(parms, NAME.predictor) : undefined;
    return predictor === undefined || predictor <= 1 ? 'flate' : undefined;
  }
  return undefined;
}

/** Whether an image is one this tool may change. See the heading for each refusal. */
function candidateOf(document: PDFDocument, ref: PDFRef, object: PDFObject): Candidate | undefined {
  if (!(object instanceof PDFRawStream)) return undefined;
  const { dict } = object;
  if (dict.lookup(NAME.subtype) !== NAME.image) return undefined;
  if (object.contents.length < MIN_IMAGE_BYTES) return undefined;
  if (dict.lookup(NAME.imageMask) === PDFBool.True) return undefined;
  if (dict.has(NAME.mask) || dict.has(NAME.decode)) return undefined;
  const sMask = dict.lookup(NAME.sMask);
  if (sMask instanceof PDFRawStream && sMask.dict.has(NAME.matte)) return undefined;
  if (numberOf(dict, NAME.bits) !== 8) return undefined;

  const width = numberOf(dict, NAME.width);
  const height = numberOf(dict, NAME.height);
  if (width === undefined || height === undefined || width < 1 || height < 1) return undefined;

  const components = componentsOf(dict.lookup(NAME.colourSpace));
  if (components === undefined) return undefined;

  const encoding = encodingOf(dict);
  if (encoding === undefined) return undefined;
  if (encoding !== 'jpeg' && width * height > MAX_RAW_PIXELS) return undefined;

  return { ref, stream: object, width, height, components, encoding };
}

/** Every image in the file this tool may change, in object order. */
export function findCandidates(document: PDFDocument): Candidate[] {
  const found: Candidate[] = [];
  for (const [ref, object] of document.context.enumerateIndirectObjects()) {
    const candidate = candidateOf(document, ref, object);
    if (candidate !== undefined) found.push(candidate);
  }
  return found;
}

/** The longest edge, in points, of the largest page: what every image is measured against. */
export function largestPageEdgePt(document: PDFDocument): number {
  let largest = 0;
  for (const page of document.getPages()) {
    const { width, height } = page.getSize();
    largest = Math.max(largest, width, height);
  }
  return largest;
}

/** The size an image is reduced to: no larger than it was, its longest edge at most `maxEdgePx`. */
export function targetSizeOf(width: number, height: number, maxEdgePx: number): TargetSize {
  const longest = Math.max(width, height);
  if (longest <= maxEdgePx) return { width, height };
  const scale = maxEdgePx / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The longest edge, in pixels, an image keeps at a resolution, against the largest page. */
export function maxEdgePxFor(largestEdgePt: number, maxDpi: number): number {
  return Math.max(1, Math.ceil((largestEdgePt / POINTS_PER_INCH) * maxDpi));
}

/** What the codec is handed for a candidate: the JPEG as it is, or its samples decoded. */
export function sourceOf(candidate: Candidate): ImageSource | undefined {
  if (candidate.encoding === 'jpeg') return { kind: 'jpeg', bytes: candidate.stream.contents };
  const data =
    candidate.encoding === 'none' ? candidate.stream.contents : decodePDFRawStream(candidate.stream).decode();
  // A stream that decodes to the wrong number of samples is damaged; leave it as the producer
  // wrote it rather than draw garbage into a JPEG.
  if (data.length < candidate.width * candidate.height * candidate.components) return undefined;
  return {
    kind: 'pixels',
    width: candidate.width,
    height: candidate.height,
    components: candidate.components,
    data,
  };
}

/** Whether a re-encoded image is worth keeping. */
export function isWorthKeeping(originalBytes: number, reencodedBytes: number): boolean {
  return reencodedBytes <= originalBytes * (1 - MIN_SAVING);
}

/**
 * Put the re-encoded JPEG in the image's place, under the same object number.
 *
 * Same number, so every page and form that draws the image still finds it. The dictionary is
 * copied and only the entries that describe the encoding change; anything else on it —
 * `/SMask`, `/Intent`, `/Interpolate`, an `/OC` membership — is the document's and stays.
 * A grey image becomes RGB, because a canvas encodes three components.
 */
export function replaceImage(
  document: PDFDocument,
  candidate: Candidate,
  jpeg: Uint8Array,
  size: TargetSize,
): void {
  const dict = candidate.stream.dict.clone(document.context);
  dict.set(NAME.filter, NAME.dct);
  dict.delete(NAME.decodeParms);
  dict.set(NAME.width, PDFNumber.of(size.width));
  dict.set(NAME.height, PDFNumber.of(size.height));
  dict.set(NAME.bits, PDFNumber.of(8));
  if (candidate.components === 1) dict.set(NAME.colourSpace, NAME.rgb);
  document.context.assign(candidate.ref, PDFRawStream.of(dict, jpeg));
}
