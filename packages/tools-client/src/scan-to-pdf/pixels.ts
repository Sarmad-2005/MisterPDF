/**
 * Turning a photograph into pixels and back — FR-126.
 *
 * The browser's own decoder and encoder, through `createImageBitmap` and `OffscreenCanvas`, both
 * of which a worker has. The same route Compress PDF takes for the same reason: no codec of our
 * own to ship (FR-501), and a decoder the browser already keeps patched.
 *
 * Decoding goes through `createImageBitmap`, which applies a photograph's EXIF orientation. A
 * phone stores most pictures sideways with a note saying which way is up, and embedding those
 * bytes untouched would put a sideways page in the PDF.
 *
 * A seam, so the suite can run the real arithmetic around a decoder it controls; by default the
 * browser's, which the suite also drives through `@napi-rs/canvas`.
 *
 * > FR-126, HW-02, FR-501
 */

import { createError, ToolErrorException, type FormatId } from '@misterpdf/core';

import type { RgbaImage } from './warp.js';

export interface ScanCodec {
  /** Decode, upright, at most `maxEdge` pixels on the long side. */
  readonly decode: (bytes: Uint8Array, format: FormatId, maxEdge: number) => Promise<RgbaImage>;
  /** Encode as a JPEG at the given quality, 0 to 1. */
  readonly encode: (image: RgbaImage, quality: number) => Promise<Uint8Array>;
}

const MEDIA_TYPE: Readonly<Partial<Record<FormatId, string>>> = Object.freeze({
  jpg: 'image/jpeg', // config-exempt: IANA media type, RFC 2046
  png: 'image/png', // config-exempt: IANA media type, RFC 2083
});

function canvasOf(width: number, height: number): {
  canvas: OffscreenCanvas;
  context: OffscreenCanvasRenderingContext2D;
} {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new ToolErrorException(createError('Internal', {}));
  }
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (context === null) throw new ToolErrorException(createError('Internal', {}));
  return { canvas, context };
}

/** Release a canvas's backing store now rather than when the collector gets to it. */
function release(canvas: OffscreenCanvas): void {
  canvas.width = 1;
  canvas.height = 1;
}

export const browserCodec: ScanCodec = {
  decode: async (bytes, format, maxEdge) => {
    const bitmap = await createImageBitmap(
      new Blob([new Uint8Array(bytes)], { type: MEDIA_TYPE[format] ?? '' }),
    );
    try {
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height, 1));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const { canvas, context } = canvasOf(width, height);
      try {
        context.drawImage(bitmap, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height);
        return { width, height, data: pixels.data };
      } finally {
        release(canvas);
      }
    } finally {
      bitmap.close();
    }
  },
  encode: async (image, quality) => {
    const { canvas, context } = canvasOf(image.width, image.height);
    try {
      const pixels = context.createImageData(image.width, image.height);
      pixels.data.set(image.data);
      context.putImageData(pixels, 0, 0);
      const blob = await canvas.convertToBlob({ type: MEDIA_TYPE.jpg ?? '', quality });
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      release(canvas);
    }
  },
};
