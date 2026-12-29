/**
 * Finding what changed between two texts — FR-125.
 *
 * Two levels, because the two questions differ in size. Which *lines* changed is asked of whole
 * documents — thousands of lines each — and has to stay fast however different they are. Which
 * *words* changed is asked of one line against its counterpart, a few dozen words each, where an
 * exact answer is cheap.
 *
 * ## Why patience diff for lines, and a quadratic one only inside a bound
 *
 * The textbook longest-common-subsequence table is exact and costs the product of the two
 * lengths in time and memory. Two unrelated 5,000-line contracts are twenty-five million cells,
 * which a phone holding both documents does not have to spare. So lines are matched the way
 * patience diff matches them: lines that occur exactly once in each text are anchors, the
 * longest run of anchors in the same order splits the problem, and each gap is solved again on
 * its own. Documents that share structure — the case Compare is for — break up into small gaps
 * almost immediately. A gap with no anchors is solved exactly if it fits in `cellBudget`, and
 * reported as wholly replaced if it does not, which for two passages sharing no unique line is
 * what a reader would call it anyway.
 *
 * The budget is a bound on work rather than on input: it changes how finely an unanchored gap is
 * described, never whether a comparison happens or what it reports as unchanged.
 *
 * > FR-125, HW-02, PR-12
 */

/** One step from the first sequence to the second. */
export type DiffOp =
  | { readonly kind: 'equal'; readonly a: number; readonly b: number }
  | { readonly kind: 'delete'; readonly a: number }
  | { readonly kind: 'insert'; readonly b: number };

/** The cells an exact solve of one unanchored gap may use. A work bound; see the heading. */
export const LINE_CELL_BUDGET = 1_000_000; // config-exempt: algorithmic work bound, not an input limit

/**
 * How deep anchoring may recurse before a gap is solved directly. Each level is a stack frame, and
 * a pathological document — every line unique, each gap holding one anchor — would otherwise
 * recurse once per line. Real documents settle in a handful of levels.
 */
const MAX_DEPTH = 64; // config-exempt: recursion bound, keeps the stack well inside every engine's limit

/** Exact LCS over two short ranges, as operations in order. */
function exact(
  a: readonly string[],
  b: readonly string[],
  aFrom: number,
  aTo: number,
  bFrom: number,
  bTo: number,
  out: DiffOp[],
): void {
  const n = aTo - aFrom;
  const m = bTo - bFrom;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[aFrom + i] === b[bFrom + j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[aFrom + i] === b[bFrom + j]) {
      out.push({ kind: 'equal', a: aFrom + i, b: bFrom + j });
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
      out.push({ kind: 'delete', a: aFrom + i });
      i += 1;
    } else {
      out.push({ kind: 'insert', b: bFrom + j });
      j += 1;
    }
  }
  for (; i < n; i += 1) out.push({ kind: 'delete', a: aFrom + i });
  for (; j < m; j += 1) out.push({ kind: 'insert', b: bFrom + j });
}

/** Indices of the entries occurring exactly once in the range. */
function uniqueIn(items: readonly string[], from: number, to: number): Map<string, number> {
  const seen = new Map<string, number>();
  const repeated = new Set<string>();
  for (let index = from; index < to; index += 1) {
    const item = items[index] ?? '';
    if (seen.has(item)) repeated.add(item);
    else seen.set(item, index);
  }
  for (const item of repeated) seen.delete(item);
  return seen;
}

/** The longest increasing run of `b` indices, as pairs, by patience sorting. */
function longestIncreasing(pairs: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const tails: number[] = [];
  const previous = new Int32Array(pairs.length).fill(-1);
  for (let index = 0; index < pairs.length; index += 1) {
    const value = pairs[index]?.[1] ?? 0;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((pairs[tails[middle] ?? 0]?.[1] ?? 0) < value) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = tails[low - 1] ?? -1;
    tails[low] = index;
  }
  const result: (readonly [number, number])[] = [];
  let at = tails[tails.length - 1] ?? -1;
  while (at >= 0) {
    const pair = pairs[at];
    if (pair !== undefined) result.push(pair);
    at = previous[at] ?? -1;
  }
  return result.reverse();
}

function solve(
  a: readonly string[],
  b: readonly string[],
  aFrom: number,
  aTo: number,
  bFrom: number,
  bTo: number,
  cellBudget: number,
  out: DiffOp[],
  depth = 0,
): void {
  // Common prefix and suffix, which is most of two versions of one document.
  while (aFrom < aTo && bFrom < bTo && a[aFrom] === b[bFrom]) {
    out.push({ kind: 'equal', a: aFrom, b: bFrom });
    aFrom += 1;
    bFrom += 1;
  }
  const suffix: DiffOp[] = [];
  while (aTo > aFrom && bTo > bFrom && a[aTo - 1] === b[bTo - 1]) {
    aTo -= 1;
    bTo -= 1;
    suffix.push({ kind: 'equal', a: aTo, b: bTo });
  }

  if (aFrom === aTo || bFrom === bTo) {
    for (let index = aFrom; index < aTo; index += 1) out.push({ kind: 'delete', a: index });
    for (let index = bFrom; index < bTo; index += 1) out.push({ kind: 'insert', b: index });
  } else {
    const inA = uniqueIn(a, aFrom, aTo);
    const inB = uniqueIn(b, bFrom, bTo);
    const pairs: (readonly [number, number])[] = [];
    for (const [item, index] of inA) {
      const other = inB.get(item);
      if (other !== undefined) pairs.push([index, other]);
    }
    pairs.sort((left, right) => left[0] - right[0]);
    const anchors = longestIncreasing(pairs);

    if (anchors.length > 0 && depth < MAX_DEPTH) {
      let aAt = aFrom;
      let bAt = bFrom;
      for (const [aAnchor, bAnchor] of anchors) {
        solve(a, b, aAt, aAnchor, bAt, bAnchor, cellBudget, out, depth + 1);
        out.push({ kind: 'equal', a: aAnchor, b: bAnchor });
        aAt = aAnchor + 1;
        bAt = bAnchor + 1;
      }
      solve(a, b, aAt, aTo, bAt, bTo, cellBudget, out, depth + 1);
    } else if ((aTo - aFrom) * (bTo - bFrom) <= cellBudget) {
      exact(a, b, aFrom, aTo, bFrom, bTo, out);
    } else {
      for (let index = aFrom; index < aTo; index += 1) out.push({ kind: 'delete', a: index });
      for (let index = bFrom; index < bTo; index += 1) out.push({ kind: 'insert', b: index });
    }
  }

  for (let index = suffix.length - 1; index >= 0; index -= 1) {
    const op = suffix[index];
    if (op !== undefined) out.push(op);
  }
}

/**
 * The operations that turn `a` into `b`, in order: every index of each appears exactly once.
 */
export function diffSequences(
  a: readonly string[],
  b: readonly string[],
  cellBudget: number = LINE_CELL_BUDGET,
): DiffOp[] {
  const out: DiffOp[] = [];
  solve(a, b, 0, a.length, 0, b.length, cellBudget, out);
  return out;
}
