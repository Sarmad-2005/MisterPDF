/**
 * The arithmetic behind the signature pad — FR-118.
 *
 * Pulled out of the component for the reason `overlay/preview.ts` is: this project installs no
 * DOM renderer, so a component is the one thing that cannot be exercised, and the right amount of
 * untested logic inside one is as close to none as the framework allows. Two decisions live here.
 *
 * ## Where a pointer is, in the canvas's own pixels
 *
 * The canvas is drawn at a fixed resolution and shown at whatever width the column gives it, so
 * a pointer's position on screen has to be scaled into the canvas's coordinates — or the line
 * appears a finger's width away from the finger on every phone narrower than the canvas.
 *
 * ## The signature is its ink, not its canvas
 *
 * The exported picture is cropped to the drawn strokes, plus a small margin. Without the crop a
 * signature scrawled in one corner of the pad would carry the whole empty pad with it, and the
 * tool — which sizes an image as large as fits the page or the box and scales from there — would
 * place a mostly-empty rectangle whose ink is a fraction of what the person asked for.
 */

/** A rectangle in canvas pixels, origin at the top left as a canvas has it. */
export interface PixelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * A pointer's position in the canvas's own pixels.
 *
 * `shown` is the canvas's box on screen (`getBoundingClientRect`), `size` its drawing resolution.
 * A canvas shown with no width answers with the origin rather than dividing by zero.
 */
export function canvasPointOf(
  client: { readonly x: number; readonly y: number },
  shown: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  size: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } {
  if (!(shown.width > 0) || !(shown.height > 0)) return { x: 0, y: 0 };
  return {
    x: ((client.x - shown.left) / shown.width) * size.width,
    y: ((client.y - shown.top) / shown.height) * size.height,
  };
}

/** Bytes per pixel in `ImageData`: red, green, blue, alpha. */
const CHANNELS = 4;

/**
 * The smallest box holding every pixel with any ink in it, or `undefined` for an empty pad.
 *
 * Ink is anything not fully transparent: the pad is cleared to transparent and drawn on in an
 * opaque colour, so the alpha channel alone tells them apart, and an anti-aliased edge counts.
 */
export function inkBoundsOf(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): PixelBox | undefined {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = pixels[(y * width + x) * CHANNELS + 3] ?? 0;
      if (alpha === 0) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }

  if (right < 0) return undefined;
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** A box grown by `margin` on every side, kept inside the canvas. */
export function withMargin(
  box: PixelBox,
  margin: number,
  size: { readonly width: number; readonly height: number },
): PixelBox {
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  const right = Math.min(size.width, box.x + box.width + margin);
  const bottom = Math.min(size.height, box.y + box.height + margin);
  return { x, y, width: right - x, height: bottom - y };
}
