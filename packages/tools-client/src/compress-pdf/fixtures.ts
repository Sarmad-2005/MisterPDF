/**
 * Documents to compress — FR-115.
 *
 * Built from real encoded images, made on the Node canvas `testing/canvas.ts` provides, so the
 * sizes the tests compare are the sizes a real encoder produces. The images are noisy on
 * purpose: a flat colour compresses to nothing whatever the level, and would make every size
 * assertion pass for the wrong reason.
 */

import {
  concatTransformationMatrix,
  drawObject,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  popGraphicsState,
  pushGraphicsState,
  StandardFonts,
  type PDFContext,
  type PDFDict,
} from 'pdf-lib';

import { patternedPng, scanLikeJpeg } from '../testing/canvas.js';

/** The page every fixture uses: 400 x 300 points. */
export const PAGE = Object.freeze({ width: 400, height: 300 });

/** Words on the page, which must survive compression as selectable text. */
export const WORDS = 'quarterly figures, attached as requested';

async function documentWithTitle(): Promise<PDFDocument> {
  const document = await PDFDocument.create({ updateMetadata: false });
  document.setTitle('compression fixture');
  return document;
}

let photoBytes: Uint8Array | undefined;

/** A 1600 x 1200 JPEG at quality 0.95: a phone photo, or a 300 DPI scan of a small page. */
export async function bigPhoto(): Promise<Uint8Array> {
  photoBytes ??= await scanLikeJpeg(1600, 1200, 0.95);
  return photoBytes;
}

/** One page: the photo, full bleed, with a line of text over it. */
export async function photoDocument(): Promise<Uint8Array> {
  const document = await documentWithTitle();
  const page = document.addPage([PAGE.width, PAGE.height]);
  page.drawImage(await document.embedJpg(await bigPhoto()), { x: 0, y: 0, ...PAGE });
  page.drawText(WORDS, { x: 20, y: 20, size: 12, font: await document.embedFont(StandardFonts.Helvetica) });
  return document.save();
}

/** A noisy PNG, which pdf-lib embeds as Flate-compressed RGB samples. */
export async function pngDocument(): Promise<Uint8Array> {
  const document = await documentWithTitle();
  const page = document.addPage([PAGE.width, PAGE.height]);
  page.drawImage(await document.embedPng(await patternedPng(1200, 900)), { x: 0, y: 0, ...PAGE });
  return document.save();
}

/** Register a raw image XObject and draw it full page. */
async function documentWithRawImage(
  dictOf: (context: PDFContext) => PDFDict,
  contents: Uint8Array,
): Promise<Uint8Array> {
  const document = await documentWithTitle();
  const page = document.addPage([PAGE.width, PAGE.height]);
  const stream = PDFRawStream.of(dictOf(document.context), contents);
  const ref = document.context.register(stream);
  page.node.setXObject(PDFName.of('Im0'), ref);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(PAGE.width, 0, 0, PAGE.height, 0, 0),
    drawObject('Im0'),
    popGraphicsState(),
  );
  return document.save();
}

/** Deterministic noise, one byte per sample. */
function noise(length: number): Uint8Array {
  const out = new Uint8Array(length);
  let seed = 11;
  for (let index = 0; index < length; index += 1) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    out[index] = seed % 256;
  }
  return out;
}

/** An uncompressed 800 x 600 grey image: the worst a producer can write. */
export async function rawGreyDocument(): Promise<Uint8Array> {
  return documentWithRawImage(
    (context) =>
      context.obj({ Type: 'XObject', Subtype: 'Image', Width: 800, Height: 600, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }),
    noise(800 * 600),
  );
}

/** A JPEG labelled CMYK. Left alone: a canvas cannot re-encode CMYK faithfully. */
export async function cmykDocument(): Promise<Uint8Array> {
  return documentWithRawImage(
    (context) => context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1600,
      Height: 1200,
      ColorSpace: 'DeviceCMYK',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
    }),
    await bigPhoto(),
  );
}

/** A JPEG with a `/Decode` array, which inverts it. Left alone. */
export async function decodeArrayDocument(): Promise<Uint8Array> {
  return documentWithRawImage(
    (context) => context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1600,
      Height: 1200,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
      Decode: [1, 0, 1, 0, 1, 0],
    }),
    await bigPhoto(),
  );
}

/** Text only, saved without object streams: what an older producer writes. */
export async function textOnlyDocument(): Promise<Uint8Array> {
  const document = await documentWithTitle();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < 4; index += 1) {
    const page = document.addPage([PAGE.width, PAGE.height]);
    for (let line = 0; line < 20; line += 1) {
      page.drawText(`${WORDS} ${String(index)}-${String(line)}`, { x: 20, y: 280 - line * 13, size: 10, font });
    }
  }
  return document.save({ useObjectStreams: false });
}

/** Every image XObject in a document: its pixel size and its filter. */
export async function imagesOf(
  bytes: Uint8Array,
): Promise<{ width: number; height: number; filter: string; colourSpace: string; bytes: number }[]> {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const found: { width: number; height: number; filter: string; colourSpace: string; bytes: number }[] = [];
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    if (object.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    const number = (key: string): number => {
      const value = object.dict.lookup(PDFName.of(key));
      return value instanceof PDFNumber ? value.asNumber() : -1;
    };
    found.push({
      width: number('Width'),
      height: number('Height'),
      filter: String(object.dict.lookup(PDFName.of('Filter')) ?? 'none'),
      colourSpace: String(object.dict.lookup(PDFName.of('ColorSpace'))),
      bytes: object.contents.length,
    });
  }
  return found;
}
