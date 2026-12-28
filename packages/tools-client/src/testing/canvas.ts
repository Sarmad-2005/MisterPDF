/**
 * A real canvas under test — FR-122, FR-115.
 *
 * `raster/canvas.ts` draws on an `OffscreenCanvas`, which a browser worker has and Node does
 * not, and until Batch F that meant the drawing was the one step nothing exercised. For most
 * tools that was an acceptable trade. For Redact it is not: the acceptance criterion is that
 * the redacted text is absent from the file the tool really writes, and a stand-in drawer
 * would make that a statement about the stand-in.
 *
 * So this installs an `OffscreenCanvas` (and a `createImageBitmap` for Compress) built on
 * `@napi-rs/canvas`, the same Skia binding pdf.js itself uses for rendering in Node. The
 * production code then runs unmodified: pdf.js renders, the covers are painted, the encoder
 * encodes. Only the surface underneath is different, and the members provided are exactly
 * the ones the production code calls — a missing one fails the test loudly rather than
 * quietly drawing nothing.
 *
 * A test-only dependency (MIT): nothing under `src/` outside `testing/` may import it, and the
 * browser bundle never sees it.
 */

import { createCanvas, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import { vi } from 'vitest';

/** Skia's JPEG quality is 0 to 100; the web's is 0 to 1. */
const PERCENT = 100; // config-exempt: unit conversion

/** The browser's default when `convertToBlob` is given no quality. */
const DEFAULT_JPEG_QUALITY = 0.92; // config-exempt: the HTML specification's default

class NodeOffscreenCanvas {
  readonly #canvas: Canvas;

  constructor(width: number, height: number) {
    this.#canvas = createCanvas(width, height);
  }

  get width(): number {
    return this.#canvas.width;
  }

  set width(value: number) {
    this.#canvas.width = value;
  }

  get height(): number {
    return this.#canvas.height;
  }

  set height(value: number) {
    this.#canvas.height = value;
  }

  getContext(kind: string): unknown {
    return kind === '2d' ? this.#canvas.getContext('2d') : null;
  }

  async convertToBlob(options: { type?: string; quality?: number } = {}): Promise<Blob> {
    const type = options.type ?? 'image/png';
    const bytes =
      type === 'image/jpeg'
        ? await this.#canvas.encode(
            'jpeg',
            Math.round((options.quality ?? DEFAULT_JPEG_QUALITY) * PERCENT),
          )
        : await this.#canvas.encode('png');
    return new Blob([new Uint8Array(bytes)], { type });
  }

  /** What `drawImage` is given when this canvas is the source. */
  get native(): Canvas {
    return this.#canvas;
  }
}

/** A decoded image, standing in for an `ImageBitmap`. */
interface NodeBitmap {
  readonly width: number;
  readonly height: number;
  close(): void;
}

/**
 * `createImageBitmap(source, { resizeWidth, resizeHeight })`: decode, and resample if asked.
 *
 * The two sources the production code passes: an encoded image as a `Blob`, and a canvas it
 * has written pixels into. The returned object is a canvas, which `drawImage` on a Skia
 * context accepts, so the production code draws it exactly as it would draw a real bitmap.
 */
async function createNodeImageBitmap(
  source: Blob | NodeOffscreenCanvas,
  options: { resizeWidth?: number; resizeHeight?: number } = {},
): Promise<NodeBitmap> {
  const image: Image | Canvas =
    source instanceof NodeOffscreenCanvas
      ? source.native
      : await loadImage(Buffer.from(await source.arrayBuffer()));
  const width = options.resizeWidth ?? image.width;
  const height = options.resizeHeight ?? image.height;
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  return Object.assign(canvas, { close: () => undefined });
}

/** Give this test file a canvas. Call from `beforeAll`; `vi.unstubAllGlobals` undoes it. */
export function installNodeCanvas(): void {
  vi.stubGlobal('OffscreenCanvas', NodeOffscreenCanvas);
  vi.stubGlobal('createImageBitmap', createNodeImageBitmap);
}

/** The colour of one pixel of an encoded image, as `[r, g, b]`. */
export async function pixelOf(
  encoded: Uint8Array,
  x: number,
  y: number,
): Promise<readonly [number, number, number]> {
  const image = await loadImage(Buffer.from(encoded));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const [r = 0, g = 0, b = 0] = context.getImageData(x, y, 1, 1).data;
  return [r, g, b];
}

/** The pixel size of an encoded image. */
export async function imageSizeOf(encoded: Uint8Array): Promise<{ width: number; height: number }> {
  const image = await loadImage(Buffer.from(encoded));
  return { width: image.width, height: image.height };
}

/**
 * A JPEG of the given size: a white page with a dark band and some noise, so it compresses
 * like a photograph or a scan rather than like a flat colour.
 */
export async function scanLikeJpeg(width: number, height: number, quality = 0.95): Promise<Uint8Array> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  // Deterministic noise: the same fixture every run, so a size assertion cannot flake.
  let seed = 7;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      const shade = 128 + (seed % 128);
      context.fillStyle = `rgb(${shade},${(shade * 7) % 256},${(shade * 3) % 256})`;
      context.fillRect(x, y, 2, 2);
    }
  }
  context.fillStyle = '#000000';
  context.fillRect(Math.floor(width / 10), Math.floor(height / 2), Math.floor(width / 2), Math.floor(height / 20) + 1);
  return new Uint8Array(await canvas.encode('jpeg', Math.round(quality * PERCENT)));
}

/** A PNG of the given size, patterned so it does not compress to nothing. */
export async function patternedPng(width: number, height: number): Promise<Uint8Array> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  for (let y = 0; y < height; y += 3) {
    for (let x = 0; x < width; x += 3) {
      context.fillStyle = `rgb(${(x * 7 + y) % 256},${(x + y * 3) % 256},${(x * y) % 256})`;
      context.fillRect(x, y, 3, 3);
    }
  }
  return new Uint8Array(await canvas.encode('png'));
}
