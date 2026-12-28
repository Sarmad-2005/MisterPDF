/**
 * Placing an annotation's appearance into the page it sits on — FR-120.
 *
 * An annotation is not page content. It is a dictionary hanging off the page's `/Annots`
 * array with its own appearance stream, which the *viewer* composites over the page when it
 * draws it. Flattening means doing that compositing once, into the page's content stream, so
 * that every later reader sees the same thing without having to understand annotations at
 * all. This module is the geometry half of that: where on the page the appearance goes.
 *
 * ## The transform, and why it is not just "draw it at /Rect"
 *
 * An appearance stream is a form XObject, so it has its own coordinate system, declared by
 * `/BBox` and optionally reshaped by `/Matrix`. `/Rect` is where the annotation lives on the
 * page. The two have no reason to agree: a stamp authored in a 100×100 box can be placed in a
 * 300×80 rectangle, and a `/Matrix` may rotate the box as well.
 *
 * ISO 32000-1 §12.5.5 gives the algorithm, and it is not optional — a viewer that skipped it
 * would draw a rotated stamp in the wrong place and at the wrong size:
 *
 * 1. Map the four corners of `/BBox` through `/Matrix`.
 * 2. Take the bounding box of those four mapped points.
 * 3. Find the transform that maps *that* box onto `/Rect`.
 *
 * Step 3 is what this returns. `/Matrix` itself is deliberately *not* folded in, because the
 * `Do` operator applies a form XObject's own `/Matrix` when it draws it — composing it here
 * as well would apply the rotation twice.
 *
 * ## Degenerate boxes
 *
 * A zero-width or zero-height mapped box would divide by zero and put `NaN` in the content
 * stream, which is a corrupt page rather than a misplaced stamp. The scale falls back to 1 on
 * that axis. Such an appearance is empty by construction, so the fallback decides where
 * nothing is drawn, which is why it is a fallback rather than a refusal.
 */

/** A PDF transformation matrix, in the order the `cm` operator takes it. */
export interface Transform {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

/** The identity, which is what `/Matrix` means when it is absent (ISO 32000-1 8.10.2). */
export const IDENTITY: Transform = Object.freeze({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });

/** An axis-aligned box, as `/BBox` and `/Rect` both are. */
export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * A box from four numbers, with the corners put the right way round.
 *
 * The specification says a `/Rect` *should* be written with its lower-left corner first and
 * requires readers to normalise it anyway (ISO 32000-1 12.5.2), because producers write them
 * either way round. Taking the numbers at face value would give a negative width and a stamp
 * drawn off the page.
 */
export function boxOf(numbers: readonly number[]): Box | undefined {
  const [p, q, r, s] = numbers;
  if (p === undefined || q === undefined || r === undefined || s === undefined) return undefined;
  if (![p, q, r, s].every((value) => Number.isFinite(value))) return undefined;
  return {
    x0: Math.min(p, r),
    y0: Math.min(q, s),
    x1: Math.max(p, r),
    y1: Math.max(q, s),
  };
}

/** A transform from six numbers, or `undefined` if they are not six usable numbers. */
export function transformOf(numbers: readonly number[]): Transform | undefined {
  const [a, b, c, d, e, f] = numbers;
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined ||
    e === undefined ||
    f === undefined
  ) {
    return undefined;
  }
  if (![a, b, c, d, e, f].every((value) => Number.isFinite(value))) return undefined;
  return { a, b, c, d, e, f };
}

/** One point through a matrix. */
function mapPoint(m: Transform, x: number, y: number): readonly [number, number] {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

/** Step 2: the bounding box of `/BBox`'s four corners after `/Matrix`. */
export function mappedBounds(bbox: Box, matrix: Transform): Box {
  const corners = [
    mapPoint(matrix, bbox.x0, bbox.y0),
    mapPoint(matrix, bbox.x1, bbox.y0),
    mapPoint(matrix, bbox.x1, bbox.y1),
    mapPoint(matrix, bbox.x0, bbox.y1),
  ];
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

/**
 * Step 3: the transform that puts the appearance's mapped bounds onto the annotation's
 * rectangle. This is what goes in the page's content stream as a `cm` operator.
 */
export function appearanceTransform(rect: Box, bbox: Box, matrix: Transform): Transform {
  const bounds = mappedBounds(bbox, matrix);

  const boundsWidth = bounds.x1 - bounds.x0;
  const boundsHeight = bounds.y1 - bounds.y0;

  // See the heading: 1 rather than a refusal, because an appearance with no extent draws
  // nothing and the only question is where nothing goes.
  const scaleX = boundsWidth === 0 ? 1 : (rect.x1 - rect.x0) / boundsWidth;
  const scaleY = boundsHeight === 0 ? 1 : (rect.y1 - rect.y0) / boundsHeight;

  return {
    a: scaleX,
    b: 0,
    c: 0,
    d: scaleY,
    e: rect.x0 - bounds.x0 * scaleX,
    f: rect.y0 - bounds.y0 * scaleY,
  };
}
