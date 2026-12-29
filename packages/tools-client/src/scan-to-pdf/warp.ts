/**
 * Cutting the sheet out and squaring it up — FR-126.
 *
 * A sheet photographed at an angle is a quadrilateral in the picture: rotated, and narrower at
 * the end further from the lens. One projective transform (a homography) maps the rectangle the
 * page should be onto that quadrilateral, so every pixel of the output can be read from where it
 * fell in the photograph. That single step is both the deskew and the perspective correction, and
 * it is exact for a flat sheet: no rotation is estimated separately, so none can disagree with it.
 *
 * ## The output's size
 *
 * The page's proportions are the quadrilateral's: its longer top or bottom edge by its longer side,
 * which preserves the detail the photograph had rather than inventing any. The long edge is capped
 * at what a flatbed scanner produces for an A4 page at 300 DPI; a 48-megapixel photograph of a
 * receipt has no more to give than that, and a page twice the size is a PDF twice the size.
 *
 * Plain arithmetic over RGBA arrays, so it is tested without a canvas.
 *
 * > FR-126, HW-02
 */

import type { Point, Quad } from './edges.js';

/** A picture: four bytes per pixel, rows packed. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** A4's long edge at 300 DPI: what a document scanner produces. */
export const MAX_OUTPUT_EDGE_PX = 3508; // config-exempt: ISO 216 A4 at 300 DPI, a format constant

/** The eight coefficients of a homography, the ninth being 1. */
type Homography = readonly [number, number, number, number, number, number, number, number];

/** Solve `A x = b` for eight unknowns by Gaussian elimination with partial pivoting. */
function solve8(rows: number[][]): Homography | undefined {
  const n = 8;
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(rows[row]?.[column] ?? 0) > Math.abs(rows[pivot]?.[column] ?? 0)) pivot = row;
    }
    const pivotRow = rows[pivot];
    const current = rows[column];
    if (pivotRow === undefined || current === undefined) return undefined;
    if (Math.abs(pivotRow[column] ?? 0) < 1e-12) return undefined;
    rows[pivot] = current;
    rows[column] = pivotRow;
    for (let row = 0; row < n; row += 1) {
      const target = rows[row];
      if (row === column || target === undefined) continue;
      const factor = (target[column] ?? 0) / (pivotRow[column] ?? 1);
      for (let k = column; k <= n; k += 1) target[k] = (target[k] ?? 0) - factor * (pivotRow[k] ?? 0);
    }
  }
  const x = rows.map((row, index) => (row[n] ?? 0) / (row[index] ?? 1));
  return [x[0] ?? 0, x[1] ?? 0, x[2] ?? 0, x[3] ?? 0, x[4] ?? 0, x[5] ?? 0, x[6] ?? 0, x[7] ?? 0];
}

/** The homography taking each `from` point to the matching `to` point. */
export function homography(from: readonly Point[], to: readonly Point[]): Homography | undefined {
  const rows: number[][] = [];
  for (let index = 0; index < 4; index += 1) {
    const { x: u, y: v } = from[index] ?? { x: 0, y: 0 };
    const { x, y } = to[index] ?? { x: 0, y: 0 };
    rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    rows.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  }
  return solve8(rows);
}

/** Where a point lands under a homography. */
export function project(h: Homography, point: Point): Point {
  const w = h[6] * point.x + h[7] * point.y + 1;
  return {
    x: (h[0] * point.x + h[1] * point.y + h[2]) / w,
    y: (h[3] * point.x + h[4] * point.y + h[5]) / w,
  };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The rectangle a quadrilateral becomes, in pixels. See the heading. */
export function outputSizeFor(quad: Quad): { readonly width: number; readonly height: number } {
  const width = Math.max(distance(quad.topLeft, quad.topRight), distance(quad.bottomLeft, quad.bottomRight));
  const height = Math.max(distance(quad.topLeft, quad.bottomLeft), distance(quad.topRight, quad.bottomRight));
  const scale = Math.min(1, MAX_OUTPUT_EDGE_PX / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * Read the quadrilateral out of the picture as an upright rectangle, sampling bilinearly.
 *
 * Returns `undefined` for a quadrilateral no homography fits — three corners in a line — which
 * `edges.ts` never produces and a caller with its own corners might.
 */
export function warpQuad(source: RgbaImage, quad: Quad): RgbaImage | undefined {
  const { width, height } = outputSizeFor(quad);
  const h = homography(
    [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ],
    [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft],
  );
  if (h === undefined) return undefined;

  const out = new Uint8ClampedArray(width * height * 4);
  const maxX = source.width - 1;
  const maxY = source.height - 1;
  for (let v = 0; v < height; v += 1) {
    for (let u = 0; u < width; u += 1) {
      const { x, y } = project(h, { x: u + 0.5, y: v + 0.5 });
      const sx = Math.min(maxX, Math.max(0, x - 0.5));
      const sy = Math.min(maxY, Math.max(0, y - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(maxX, x0 + 1);
      const y1 = Math.min(maxY, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const at = (v * width + u) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const top =
          (source.data[(y0 * source.width + x0) * 4 + channel] ?? 0) * (1 - fx) +
          (source.data[(y0 * source.width + x1) * 4 + channel] ?? 0) * fx;
        const bottom =
          (source.data[(y1 * source.width + x0) * 4 + channel] ?? 0) * (1 - fx) +
          (source.data[(y1 * source.width + x1) * 4 + channel] ?? 0) * fx;
        out[at + channel] = top * (1 - fy) + bottom * fy;
      }
    }
  }
  return { width, height, data: out };
}
