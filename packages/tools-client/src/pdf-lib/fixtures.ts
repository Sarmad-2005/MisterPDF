/**
 * Documents to work on, and documents that cannot be — D-3.
 *
 * Built rather than collected. A corpus of real PDFs would be better evidence and cannot
 * live in a repository that must not hold file content (INV-6), so these are generated:
 * each one is the smallest file that exhibits exactly one property a test cares about.
 *
 * ## Why they are shared, and what that means
 *
 * What is common here is the **format**, not the operation. "A truncated PDF" and "an
 * encrypted PDF" mean the same thing to all forty-one tools, and each one building its own
 * is how two tools come to disagree about what truncated means — which is a disagreement
 * that shows up as two different error kinds for the same file. Merge and split had a copy
 * each, and split's contained every line of merge's bar an import and one array literal.
 *
 * A tool's *own* fixtures stay with the tool. Split's outline builders are in
 * `../split-pdf/fixtures.ts` and belong there until a second tool reads an outline —
 * FR-124 plausibly will — because a fixture nobody else uses is a fixture that cannot
 * drift.
 *
 * ## Every fixture is a document with no metadata
 *
 * `updateMetadata: false`, everywhere a fixture is created or reopened. pdf-lib otherwise writes
 * `/Producer`, `/Creator` and two dates into anything it makes, which would mean every fixture in
 * this repository arrives pre-stamped — and a tool that stamped the user's document would then be
 * indistinguishable from one that did not, because the stamp was there before the tool ran. The
 * generated assertion in `testing/invariants.ts` depends on this: a fixture carrying no metadata
 * is what makes "the output carries none either" mean something.
 *
 * Reopening matters as much as creating. `PDFDocument.load` stamps too, so a fixture helper that
 * reads a document back to check its page widths would write the stamp into its own copy and
 * report a document the tool never produced.
 *
 * Test-only, and reachable only from test files.
 */

import { PDFDocument, PDFHexString, degrees } from 'pdf-lib';

/**
 * A valid PDF whose pages have the given widths, each 200 points tall.
 *
 * The width is the marker, and for splitting it does more work than it does for merging: a
 * piece can be read back and its pages checked against the pages of the source, which is
 * how "pages 4 to 6" is proved to mean pages 4 to 6 rather than three pages of something.
 */
export async function pdfWithPageWidths(widths: readonly number[]): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  for (const width of widths) {
    document.addPage([width, 200]);
  }
  return document.save();
}

/**
 * A document of `count` pages whose widths are `100, 101, 102, …`.
 *
 * The convenience the range tests are written against: page *n* has width `99 + n`, so an
 * assertion reads as the page numbers a user typed.
 */
export async function numberedPdf(count: number): Promise<Uint8Array> {
  return pdfWithPageWidths(Array.from({ length: count }, (_, index) => 100 + index));
}

/** A valid single-page PDF. */
export async function onePagePdf(width = 300): Promise<Uint8Array> {
  return pdfWithPageWidths([width]);
}

/**
 * A PDF that declares itself encrypted — FR-117, LEG-04.
 *
 * Builds the `/Encrypt` trailer entry directly, because pdf-lib cannot encrypt. `PDFDocument.load` decides a document is encrypted by looking that
 * entry up, which is the same check it performs on a document protected by a real
 * implementation, so the tool refuses on the strength of the declaration and never attempts
 * the cipher.
 */
export async function encryptedPdf(): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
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
 * Passes a header check, loads without error, and fails when its page tree is walked. Where
 * a tool meets it differs — split on `getPageCount`, merge on a page copy — and both
 * classify it the same way, which is what `DocumentPhase` in `errors.ts` is for.
 */
export function headerOnly(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.7\n');
}

/**
 * A valid PDF cut short.
 *
 * The common real-world damage: an interrupted download or a copy that stopped. The body is
 * intact and the cross-reference stream — the index saying where every object is — is cut off
 * part of the way through, so the document describes objects that are no longer all there.
 *
 * ## Why the cut is measured against the cross-reference stream, not the file
 *
 * This took a fraction of the *file* and happened to work. It was a lottery: a cut at 60% of a
 * 598-byte document lands inside the cross-reference stream, and at 60% of a 456-byte document it
 * lands in the body, where pdf-lib recovers and loads the file without complaint. Removing four
 * entries from the test documents' metadata changed their length by 142 bytes and silently turned
 * eleven damage tests into tests of a perfectly good document, each of which then failed with
 * "expected undefined to be CorruptDocument" — which is how the coincidence was found.
 *
 * So the cut is now structural. `startxref` gives the offset of the cross-reference stream, and
 * `kept` is how much of that stream survives. Anything from a tenth to nine tenths of it produces
 * the same classification, measured, at every document size the fixtures use — the damage is a
 * property of where the cut lands rather than of how long the file happens to be.
 *
 * `kept` is a parameter because two suites distinguish a document cut early from one "cut just
 * short", and with this definition that distinction is real: at 0.9 the document is complete
 * except for the tail of its index.
 */
export async function truncatedPdf(kept = 0.6): Promise<Uint8Array> {
  const complete = await pdfWithPageWidths([200, 300, 400]);

  // latin1 rather than utf8: the body is binary, and a decoder that replaces invalid sequences
  // would shift every offset after the first stream.
  const text = new TextDecoder('latin1').decode(complete);

  const marker = text.lastIndexOf('startxref');
  const offset = Number.parseInt(text.slice(marker + 'startxref'.length).trim(), 10);

  // No guard, deliberately. `pdfWithPageWidths` always writes a cross-reference stream, so both
  // of these are found; and if a future pdf-lib stops writing one, the arithmetic goes to `NaN`,
  // the slice comes back empty, and `fixtures.test.ts` fails on the claim that matters — that
  // this is a document damaged in its cross-reference table. A fixture that quietly returned
  // something undamaged is the failure this whole comment is about, and the assertion catching it
  // belongs in a test rather than in a branch nothing exercises.
  return complete.slice(0, offset + Math.floor((marker - offset) * kept));
}

/** Read a result back, as a reader would, to check what it actually contains. */
export async function pageWidthsOf(bytes: Uint8Array): Promise<number[]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  return document.getPages().map((page) => Math.round(page.getSize().width));
}

/**
 * A document whose pages carry the given rotations — FR-106.
 *
 * The non-zero case is the one that matters. A scanner writes a landscape page as a portrait
 * page turned 90°, which is why so many scanned PDFs open sideways, so a rotation tool meets
 * pre-rotated pages constantly. A fixture of all-zero pages would let an absolute
 * `setRotation` pass every test and then turn users' pages the wrong way.
 */
export async function rotatedPdf(angles: readonly number[]): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  for (const [index, angle] of angles.entries()) {
    const page = document.addPage([100 + index, 200]);
    page.setRotation(degrees(angle));
  }
  return document.save();
}

/** Read the rotations back, as a reader would. */
export async function pageRotationsOf(bytes: Uint8Array): Promise<number[]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  return document.getPages().map((page) => page.getRotation().angle);
}

/**
 * A valid PDF whose pages have the given sizes — FR-107.
 *
 * The generalisation of `pdfWithPageWidths` that Batch B needs, and the distinction is not
 * cosmetic: every tool that places something onto a page, or changes a page's boundaries,
 * behaves differently on a document whose pages are different *shapes*, and a fixture of
 * uniform pages lets an absolute-measurement bug pass every test. An A4 page beside an A3
 * drawing is the common real document — a report with a fold-out — and the one that catches
 * it.
 *
 * Shared rather than crop's own, because the property is a property of the format: "a
 * document of mixed page sizes" means the same thing to the watermark tool, the page-number
 * tool and the header tool, all three of which have to lay something out relative to a page
 * whose size they did not choose.
 */
export async function pdfWithPageSizes(
  sizes: readonly (readonly [number, number])[],
): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  for (const [width, height] of sizes) {
    document.addPage([width, height]);
  }
  return document.save();
}

/**
 * Read the crop boxes back, as a reader would — FR-107.
 *
 * pdf-lib resolves a page with no crop box of its own to its media box, which is what a
 * conforming reader does too (ISO 32000-1, 14.11.2). So an uncropped page reports its full
 * size here rather than reporting nothing, and a test can assert that a page was left alone
 * in the same terms it asserts that a page was cropped.
 */
export async function cropBoxesOf(
  bytes: Uint8Array,
): Promise<{ x: number; y: number; width: number; height: number }[]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  return document.getPages().map((page) => page.getCropBox());
}

/**
 * Read the media boxes back — FR-107.
 *
 * The other half of the crop assertion. A crop sets the crop box and must leave the media
 * box alone: the media box is the physical sheet, it governs what the page prints as, and
 * changing it is not what somebody trimming a scan's margins asked for.
 */
export async function mediaBoxesOf(
  bytes: Uint8Array,
): Promise<{ x: number; y: number; width: number; height: number }[]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  return document.getPages().map((page) => page.getMediaBox());
}


/**
 * The smallest valid PNG there is: one opaque pixel — FR-109.
 *
 * A watermark image has to be a real encoded image, because the engine decodes it rather than
 * taking our word for it, and the smallest real one keeps the fixture honest without putting
 * a picture in a repository that must hold no file content (INV-6). One pixel is enough: what
 * the tool does with an image is scale and place it, and neither depends on how many pixels
 * there are.
 *
 * Written as base64 because PNG is a binary format with a CRC per chunk, and bytes assembled
 * by hand in TypeScript would be a checksum nobody can check by reading it.
 */
const ONE_PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * The smallest valid JPEG: one pixel, baseline encoded — FR-109.
 *
 * The second of the two formats FR-109 accepts, and worth having separately rather than
 * trusting that a tool which handles PNG handles JPEG: they are decoded by different code
 * paths in the engine and chosen between by the format the registry established, so a tool
 * that embedded every image as a PNG would work perfectly on half its inputs.
 */
const ONE_PIXEL_JPG =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

/** One opaque pixel, as PNG. */
export function onePixelPng(): Uint8Array {
  return bytesOfBase64(ONE_PIXEL_PNG);
}

/** One pixel, as JPEG. */
export function onePixelJpg(): Uint8Array {
  return bytesOfBase64(ONE_PIXEL_JPG);
}

/**
 * Bytes that claim to be a PNG and are not — FR-109.
 *
 * The signature and nothing behind it, which is the image equivalent of `headerOnly`: it
 * passes a format sniff and fails when the engine tries to decode it. A watermark tool has to
 * report that as a damaged file rather than as its own fault.
 */
export function truncatedPng(): Uint8Array {
  return onePixelPng().slice(0, 20);
}

function bytesOfBase64(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
