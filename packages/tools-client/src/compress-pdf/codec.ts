/**
 * Decoding, resampling and re-encoding one image — FR-115.
 *
 * The browser's own image pipeline, reached through `createImageBitmap` and `OffscreenCanvas`:
 * the decoder the user's device already has, which is why compression needs no engine of its
 * own and no licence beyond the platform's (CON-03). Nothing here is AGPL and nothing here is
 * downloaded.
 *
 * Like `raster/canvas.ts`, it is the boring end of the tool: every decision — which images,
 * what size, whether the result is kept — is made in `images.ts`, and this only does what it
 * is told. Unlike that file it does run under test, on the canvas `testing/canvas.ts` installs.
 *
 * > FR-115, CON-03, PR-12
 */

import { createError, ToolErrorException } from '@misterpdf/core';

/** An image as the PDF holds it. */
export type ImageSource =
  | { readonly kind: 'jpeg'; readonly bytes: Uint8Array }
  | {
      readonly kind: 'pixels';
      readonly width: number;
      readonly height: number;
      /** 1 for grey, 3 for RGB, eight bits each, rows packed. */
      readonly components: 1 | 3;
      readonly data: Uint8Array;
    };

export interface TargetSize {
  readonly width: number;
  readonly height: number;
}

/** Re-encode an image as a JPEG at a size and quality. The seam a test may replace. */
export type ImageCodec = (source: ImageSource, target: TargetSize, quality: number) => Promise<Uint8Array>;

const JPEG = 'image/jpeg'; // config-exempt: IANA media type, RFC 2046
const OPAQUE = 255;
const RGBA = 4;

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

/** Raw samples into a canvas, expanded to RGBA. */
function pixelsCanvas(source: Extract<ImageSource, { kind: 'pixels' }>): OffscreenCanvas {
  const { canvas, context } = canvasOf(source.width, source.height);
  const image = context.createImageData(source.width, source.height);
  const count = source.width * source.height;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const out = pixel * RGBA;
    if (source.components === 1) {
      const grey = source.data[pixel] ?? 0;
      image.data[out] = grey;
      image.data[out + 1] = grey;
      image.data[out + 2] = grey;
    } else {
      const at = pixel * 3;
      image.data[out] = source.data[at] ?? 0;
      image.data[out + 1] = source.data[at + 1] ?? 0;
      image.data[out + 2] = source.data[at + 2] ?? 0;
    }
    image.data[out + 3] = OPAQUE;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** The real `ImageCodec`. */
export const reencodeImage: ImageCodec = async (source, target, quality) => {
  const resize = { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' } as const;
  const bitmap =
    source.kind === 'jpeg'
      ? await createImageBitmap(new Blob([new Uint8Array(source.bytes)], { type: JPEG }), resize)
      : await createImageBitmap(pixelsCanvas(source), resize);

  const { canvas, context } = canvasOf(target.width, target.height);
  try {
    context.drawImage(bitmap, 0, 0, target.width, target.height);
  } finally {
    bitmap.close();
  }
  const blob = await canvas.convertToBlob({ type: JPEG, quality });
  const encoded = new Uint8Array(await blob.arrayBuffer());
  // Released now rather than when the collector gets to it; see `raster/canvas.ts`.
  canvas.width = 1;
  canvas.height = 1;
  return encoded;
};
