/**
 * Finding the page in a photograph of one — FR-126, HW-01.
 *
 * A phone held over a sheet of paper sees the sheet and whatever it is lying on, at an angle.
 * Before the picture can become a page, the sheet's four corners have to be found, so that
 * `warp.ts` can cut it out and square it up.
 *
 * ## How the edges are found
 *
 * The sheet's edges are where the paper meets the surface under it, and the reliable thing about
 * that boundary in a document photograph is not its gradient but what is on either side: paper is
 * brighter than nearly anything people put it on. So the edge is found as the boundary of a
 * region rather than traced as a line of strong gradient:
 *
 *   1. The picture is reduced to a few hundred pixels across and to grey, and softened, so the
 *      text on the page and the grain of the table stop mattering.
 *   2. Otsu's method picks the brightness that best separates two populations — paper and not
 *      paper — and the picture is split at it.
 *   3. The largest connected bright region is the sheet. Its outline's convex hull is the sheet
 *      with any folds and shadows bridged.
 *   4. The hull is reduced to four points by repeatedly dropping the vertex whose removal changes
 *      the area least (Visvalingam–Whyatt), which finds the corners at any rotation, unlike
 *      taking extremes along the diagonals, which fails past about thirty degrees.
 *
 * Line-based detection (gradient, then a Hough transform for four strong lines) handles a white
 * sheet on a white desk, which this does not. It costs far more on the device this is measured on,
 * and fails differently rather than less — on a page with a ruled table it finds the table. The
 * failure here is visible and recoverable instead: if no believable sheet is found, nothing is
 * cropped and the user sees the whole picture, which they can retake.
 *
 * ## What counts as believable
 *
 * A quadrilateral that is convex, covers between a fifth of the frame and nearly all of it, and
 * stands out from its surroundings by a clear margin of brightness. A sheet that fills the frame
 * already is left alone: there is nothing to cut away, and a "detected" edge at the frame's own
 * border is a guess.
 *
 * Everything here is arithmetic over arrays, so it is tested without a canvas.
 *
 * > FR-126, HW-01, HW-02
 */

/** A point in pixels, from the top left. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Four corners, clockwise from the top left. */
export interface Quad {
  readonly topLeft: Point;
  readonly topRight: Point;
  readonly bottomRight: Point;
  readonly bottomLeft: Point;
}

/** A grey picture: one byte per pixel, rows packed. */
export interface GreyImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** The long edge the search works at. Enough to place a corner within a few pixels of a photo. */
export const SEARCH_EDGE_PX = 360; // config-exempt: working resolution of the detector, not a limit

/** Proportions that make a found shape a believable sheet. See the heading. */
const MIN_AREA = 0.2; // config-exempt: a sheet under a fifth of the frame is not what was photographed
const MAX_AREA = 0.97; // config-exempt: a sheet filling the frame has no edge to find
const MIN_CONTRAST = 30; // config-exempt: grey levels between paper and surface, of 255

/**
 * The picture, reduced to grey at the working resolution.
 *
 * Box-averaged rather than sampled, so a line of text cannot alias into a dark stripe.
 */
export function greyAtSearchSize(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): { readonly image: GreyImage; readonly scale: number } {
  const scale = Math.min(1, SEARCH_EDGE_PX / Math.max(width, height));
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));
  const sums = new Float64Array(outWidth * outHeight);
  const counts = new Uint32Array(outWidth * outHeight);
  for (let y = 0; y < height; y += 1) {
    const oy = Math.min(outHeight - 1, Math.floor(y * scale));
    for (let x = 0; x < width; x += 1) {
      const ox = Math.min(outWidth - 1, Math.floor(x * scale));
      const at = (y * width + x) * 4;
      // Rec. 601 luma, in integers.
      const grey = ((rgba[at] ?? 0) * 299 + (rgba[at + 1] ?? 0) * 587 + (rgba[at + 2] ?? 0) * 114) / 1000;
      const cell = oy * outWidth + ox;
      sums[cell] = (sums[cell] ?? 0) + grey;
      counts[cell] = (counts[cell] ?? 0) + 1;
    }
  }
  const data = new Uint8Array(outWidth * outHeight);
  for (let cell = 0; cell < data.length; cell += 1) {
    data[cell] = Math.round((sums[cell] ?? 0) / Math.max(1, counts[cell] ?? 1));
  }
  return { image: { width: outWidth, height: outHeight, data }, scale };
}

/** A 3 by 3 box blur, edges clamped. */
export function blurred(image: GreyImage): GreyImage {
  const { width, height, data } = image;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          sum += data[yy * width + xx] ?? 0;
          count += 1;
        }
      }
      out[y * width + x] = Math.round(sum / count);
    }
  }
  return { width, height, data: out };
}

/** Otsu's threshold: the grey level that best separates the picture into two populations. */
export function otsuThreshold(image: GreyImage): number {
  const histogram = new Uint32Array(256);
  for (const value of image.data) histogram[value] = (histogram[value] ?? 0) + 1;
  const total = image.data.length;
  let sumAll = 0;
  for (let level = 0; level < 256; level += 1) sumAll += level * (histogram[level] ?? 0);
  let sumBelow = 0;
  let countBelow = 0;
  let best = 0;
  let bestVariance = -1;
  for (let level = 0; level < 256; level += 1) {
    countBelow += histogram[level] ?? 0;
    if (countBelow === 0) continue;
    const countAbove = total - countBelow;
    if (countAbove === 0) break;
    sumBelow += level * (histogram[level] ?? 0);
    const meanBelow = sumBelow / countBelow;
    const meanAbove = (sumAll - sumBelow) / countAbove;
    const variance = countBelow * countAbove * (meanBelow - meanAbove) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = level;
    }
  }
  return best;
}

/** The largest 4-connected region brighter than `threshold`, as a mask, with its size. */
function largestBrightRegion(image: GreyImage, threshold: number): { mask: Uint8Array; size: number } {
  const { width, height, data } = image;
  const label = new Int32Array(data.length);
  const stack = new Int32Array(data.length);
  let bestLabel = 0;
  let bestSize = 0;
  let next = 1;
  for (let start = 0; start < data.length; start += 1) {
    if ((data[start] ?? 0) <= threshold || label[start] !== 0) continue;
    let size = 0;
    let top = 0;
    stack[top++] = start;
    label[start] = next;
    while (top > 0) {
      const at = stack[--top] ?? 0;
      size += 1;
      const x = at % width;
      const y = (at - x) / width;
      const neighbours = [
        x > 0 ? at - 1 : -1,
        x < width - 1 ? at + 1 : -1,
        y > 0 ? at - width : -1,
        y < height - 1 ? at + width : -1,
      ];
      for (const neighbour of neighbours) {
        if (neighbour < 0 || label[neighbour] !== 0 || (data[neighbour] ?? 0) <= threshold) continue;
        label[neighbour] = next;
        stack[top++] = neighbour;
      }
    }
    if (size > bestSize) {
      bestSize = size;
      bestLabel = next;
    }
    next += 1;
  }
  const mask = new Uint8Array(data.length);
  for (let at = 0; at < data.length; at += 1) mask[at] = label[at] === bestLabel && bestLabel !== 0 ? 1 : 0;
  return { mask, size: bestSize };
}

const ORIGIN: Point = Object.freeze({ x: 0, y: 0 });

/** An entry of a list of points, or the origin past its end — callers stay within it. */
function pick(points: readonly Point[], index: number): Point {
  return points[index] ?? ORIGIN;
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** The convex hull, by the monotone chain, counter-clockwise in a y-up frame. */
export function convexHull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const lower: Point[] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(pick(lower, lower.length - 2), pick(lower, lower.length - 1), point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: Point[] = [];
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = pick(sorted, index);
    while (upper.length >= 2 && cross(pick(upper, upper.length - 2), pick(upper, upper.length - 1), point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function triangleArea(a: Point, b: Point, c: Point): number {
  return Math.abs(cross(a, b, c)) / 2;
}

/** Reduce a convex polygon to four vertices, dropping the least significant one at a time. */
export function simplifyToFour(hull: readonly Point[]): Point[] | undefined {
  const points = [...hull];
  while (points.length > 4) {
    let weakest = 0;
    let weakestArea = Infinity;
    for (let index = 0; index < points.length; index += 1) {
      const before = pick(points, (index - 1 + points.length) % points.length);
      const at = pick(points, index);
      const after = pick(points, (index + 1) % points.length);
      const area = triangleArea(before, at, after);
      if (area < weakestArea) {
        weakestArea = area;
        weakest = index;
      }
    }
    points.splice(weakest, 1);
  }
  return points.length === 4 ? points : undefined;
}

/** The shoelace area of a polygon. */
export function polygonArea(points: readonly Point[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = pick(points, index);
    const b = pick(points, (index + 1) % points.length);
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Four points as a `Quad`, clockwise from the one nearest the top left. */
export function orderedQuad(points: readonly Point[]): Quad | undefined {
  if (points.length !== 4) return undefined;
  const cx = points.reduce((sum, point) => sum + point.x, 0) / 4;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / 4;
  // Clockwise on screen, where y grows downward, is increasing angle.
  const clockwise = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  let first = 0;
  for (let index = 1; index < 4; index += 1) {
    const point = pick(clockwise, index);
    const best = pick(clockwise, first);
    if (point.x + point.y < best.x + best.y) first = index;
  }
  const at = (offset: number): Point => pick(clockwise, (first + offset) % 4);
  return { topLeft: at(0), topRight: at(1), bottomRight: at(2), bottomLeft: at(3) };
}

function isConvex(quad: Quad): boolean {
  const ring = [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft];
  let sign = 0;
  for (let index = 0; index < 4; index += 1) {
    const turn = cross(pick(ring, index), pick(ring, (index + 1) % 4), pick(ring, (index + 2) % 4));
    if (turn === 0) return false;
    const current = Math.sign(turn);
    if (sign === 0) sign = current;
    else if (current !== sign) return false;
  }
  return true;
}

/**
 * Find the sheet in a grey picture at the search size, or `undefined` if there is no believable
 * one. The corners are in that picture's pixels.
 */
export function findSheet(image: GreyImage): Quad | undefined {
  const soft = blurred(blurred(image));
  const threshold = otsuThreshold(soft);
  const { mask, size } = largestBrightRegion(soft, threshold);
  const frame = soft.width * soft.height;
  if (size === 0) return undefined;

  // Contrast between the region and everything else.
  let inside = 0;
  let outside = 0;
  for (let at = 0; at < mask.length; at += 1) {
    if (mask[at] === 1) inside += soft.data[at] ?? 0;
    else outside += soft.data[at] ?? 0;
  }
  const outsideCount = frame - size;
  if (outsideCount === 0 || inside / size - outside / outsideCount < MIN_CONTRAST) return undefined;

  // The outline: each row's leftmost and rightmost pixel of the region, at pixel corners so a
  // region one pixel wide still has an extent.
  const outline: Point[] = [];
  for (let y = 0; y < soft.height; y += 1) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < soft.width; x += 1) {
      if (mask[y * soft.width + x] !== 1) continue;
      if (left < 0) left = x;
      right = x;
    }
    if (left >= 0) {
      outline.push({ x: left, y }, { x: left, y: y + 1 }, { x: right + 1, y }, { x: right + 1, y: y + 1 });
    }
  }

  const corners = simplifyToFour(convexHull(outline));
  const quad = corners === undefined ? undefined : orderedQuad(corners);
  if (quad === undefined || !isConvex(quad)) return undefined;
  const area = polygonArea([quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft]) / frame;
  if (area < MIN_AREA || area > MAX_AREA) return undefined;
  return quad;
}

/** Scale a quad found at the search size back to the picture's own pixels. */
export function scaledQuad(quad: Quad, scale: number): Quad {
  const up = (point: Point): Point => ({ x: point.x / scale, y: point.y / scale });
  return {
    topLeft: up(quad.topLeft),
    topRight: up(quad.topRight),
    bottomRight: up(quad.bottomRight),
    bottomLeft: up(quad.bottomLeft),
  };
}
