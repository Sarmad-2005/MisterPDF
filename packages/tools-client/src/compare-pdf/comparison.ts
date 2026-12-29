/**
 * Two documents' text, lined up — FR-125.
 *
 * The comparison is of what the documents *say*: their lines, as `text/lines.ts` reads them, with
 * whitespace collapsed. Moving a paragraph to the next page, re-wrapping it or changing its font
 * changes none of that and is not reported. That is the right default for the question people
 * bring here — "what did they change in the contract?" — and it is what "textual differences"
 * in FR-125 asks for.
 *
 * Lines are matched first (`diff.ts`); a run of lines removed beside a run of lines added is then
 * paired line for line and compared word by word, so a one-word edit shows as one word struck out
 * and one written in, rather than as a whole line replaced. Where one side of such a run is
 * longer, its extra lines are wholly removed or added.
 *
 * > FR-125
 */

import type { DocumentText } from '../text/extract.js';
import { linesOf } from '../text/lines.js';
import { diffSequences } from './diff.js';

/** A stretch of words, and whether it is common to both sides or only on this one. */
export interface Segment {
  readonly kind: 'same' | 'removed' | 'added';
  readonly text: string;
}

/** One side of a row: a line from one document, and its page there. */
export interface RowSide {
  /** One-based, as a reader counts pages. */
  readonly pageNumber: number;
  readonly segments: readonly Segment[];
}

/** One line of the comparison. A side is absent where the line exists only in the other. */
export interface ComparisonRow {
  readonly before: RowSide | undefined;
  readonly after: RowSide | undefined;
  readonly changed: boolean;
}

export interface Comparison {
  readonly rows: readonly ComparisonRow[];
  readonly wordsRemoved: number;
  readonly wordsAdded: number;
}

/** The exact-solve bound for one pair of lines. A line pair is a few dozen words; see diff.ts. */
const WORD_CELL_BUDGET = 250_000; // config-exempt: algorithmic work bound, not an input limit

interface Line {
  readonly pageNumber: number;
  readonly text: string;
}

function linesOfDocument(text: DocumentText): Line[] {
  return text.pages.flatMap((page) =>
    linesOf(page).map((line) => ({ pageNumber: page.pageIndex + 1, text: line.text })),
  );
}

function wordsOf(text: string): string[] {
  return text.length === 0 ? [] : text.split(' ');
}

/** Consecutive words of one kind, joined, so the report marks a phrase once rather than per word. */
function merged(parts: readonly Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last !== undefined && last.kind === part.kind) {
      out[out.length - 1] = { kind: last.kind, text: `${last.text} ${part.text}` };
    } else {
      out.push(part);
    }
  }
  return out;
}

function pairRow(before: Line, after: Line): { row: ComparisonRow; removed: number; added: number } {
  const a = wordsOf(before.text);
  const b = wordsOf(after.text);
  const left: Segment[] = [];
  const right: Segment[] = [];
  let removed = 0;
  let added = 0;
  for (const op of diffSequences(a, b, WORD_CELL_BUDGET)) {
    if (op.kind === 'equal') {
      left.push({ kind: 'same', text: a[op.a] ?? '' });
      right.push({ kind: 'same', text: b[op.b] ?? '' });
    } else if (op.kind === 'delete') {
      left.push({ kind: 'removed', text: a[op.a] ?? '' });
      removed += 1;
    } else {
      right.push({ kind: 'added', text: b[op.b] ?? '' });
      added += 1;
    }
  }
  return {
    row: {
      before: { pageNumber: before.pageNumber, segments: merged(left) },
      after: { pageNumber: after.pageNumber, segments: merged(right) },
      changed: true,
    },
    removed,
    added,
  };
}

/** Compare two documents' text. */
export function compareDocuments(before: DocumentText, after: DocumentText): Comparison {
  const a = linesOfDocument(before);
  const b = linesOfDocument(after);
  const ops = diffSequences(
    a.map((line) => line.text),
    b.map((line) => line.text),
  );

  const rows: ComparisonRow[] = [];
  let wordsRemoved = 0;
  let wordsAdded = 0;
  let deleted: Line[] = [];
  let inserted: Line[] = [];

  const flush = (): void => {
    const paired = Math.min(deleted.length, inserted.length);
    for (let index = 0; index < paired; index += 1) {
      const left = deleted[index];
      const right = inserted[index];
      if (left === undefined || right === undefined) continue;
      const { row, removed, added } = pairRow(left, right);
      rows.push(row);
      wordsRemoved += removed;
      wordsAdded += added;
    }
    for (const line of deleted.slice(paired)) {
      rows.push({
        before: { pageNumber: line.pageNumber, segments: [{ kind: 'removed', text: line.text }] },
        after: undefined,
        changed: true,
      });
      wordsRemoved += wordsOf(line.text).length;
    }
    for (const line of inserted.slice(paired)) {
      rows.push({
        before: undefined,
        after: { pageNumber: line.pageNumber, segments: [{ kind: 'added', text: line.text }] },
        changed: true,
      });
      wordsAdded += wordsOf(line.text).length;
    }
    deleted = [];
    inserted = [];
  };

  for (const op of ops) {
    if (op.kind === 'equal') {
      flush();
      const left = a[op.a];
      const right = b[op.b];
      if (left === undefined || right === undefined) continue;
      rows.push({
        before: { pageNumber: left.pageNumber, segments: [{ kind: 'same', text: left.text }] },
        after: { pageNumber: right.pageNumber, segments: [{ kind: 'same', text: right.text }] },
        changed: false,
      });
    } else if (op.kind === 'delete') {
      const line = a[op.a];
      if (line !== undefined) deleted.push(line);
    } else {
      const line = b[op.b];
      if (line !== undefined) inserted.push(line);
    }
  }
  flush();

  return { rows, wordsRemoved, wordsAdded };
}
