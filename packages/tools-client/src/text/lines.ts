/**
 * Runs into lines, and lines into paragraphs — FR-123, FR-124, FR-125.
 *
 * A PDF has neither. It has runs of glyphs placed at coordinates, and whether two runs are one
 * line, or two lines are one paragraph, is something a reader infers from where they sit. Three
 * tools infer it, and inferring it three ways would give three answers about the same document —
 * a paragraph Compare reports as changed that PDF to text printed as two.
 *
 * ## Content order, not geometric order
 *
 * Lines are built from runs in the order the document draws them, breaking where the producer
 * said a line ended, where the baseline moves, or where a left-to-right run jumps back to the
 * left. Sorting runs by position instead would read a two-column page straight across both
 * columns, which is the most common way text extraction produces nonsense. Content order is
 * what the producer wrote, and for the documents that matter — word processors, typesetters —
 * it is reading order.
 *
 * ## Measured in font sizes
 *
 * Every threshold is a proportion of the font size in play, not a distance in points: a gap
 * that separates two paragraphs of 9-point footnotes is half a line of a 24-point heading.
 *
 * > FR-123, FR-124, FR-125
 */

import type { FractionalBox } from '@misterpdf/core';

import type { PageText, TextRun } from './extract.js';

/** One line of text, as a reader would see it. */
export interface TextLine {
  /** The runs on it, in content order. Never empty. */
  readonly runs: readonly TextRun[];
  /** Its text, with spacing restored between runs and runs of whitespace collapsed. */
  readonly text: string;
  /** The box over every run, in the page's fractions. */
  readonly box: FractionalBox;
  /** The largest size set on the line, in points. */
  readonly fontSizePt: number;
}

/** Proportions of a font size. Typographic, not configurable: see the heading. */
const SAME_LINE = 0.5; // config-exempt: baseline tolerance in font sizes, a typographic proportion
const WORD_GAP = 0.15; // config-exempt: a space is about a quarter em; half of that is a gap
const BACKWARDS = 1; // config-exempt: a jump left of one em starts a new line
const PARAGRAPH_GAP = 0.75; // config-exempt: extra leading of three quarters of a line breaks a paragraph
const SIZE_CHANGE = 0.15; // config-exempt: a 15% change of size is a change of role

function centreY(box: FractionalBox, heightPt: number): number {
  return (box.bottomFraction + box.heightFraction / 2) * heightPt;
}

function boundsOf(runs: readonly TextRun[]): FractionalBox {
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  for (const run of runs) {
    left = Math.min(left, run.box.leftFraction);
    right = Math.max(right, run.box.leftFraction + run.box.widthFraction);
    bottom = Math.min(bottom, run.box.bottomFraction);
    top = Math.max(top, run.box.bottomFraction + run.box.heightFraction);
  }
  return {
    leftFraction: left,
    bottomFraction: bottom,
    widthFraction: right - left,
    heightFraction: top - bottom,
  };
}

function textOf(runs: readonly TextRun[], widthPt: number): string {
  let text = '';
  let previous: TextRun | undefined;
  for (const run of runs) {
    if (previous !== undefined && text.length > 0 && !/\s$/.test(text) && !/^\s/.test(run.text)) {
      const gapPt =
        (run.box.leftFraction - (previous.box.leftFraction + previous.box.widthFraction)) * widthPt;
      const size = Math.max(previous.fontSizePt, run.fontSizePt);
      if (Math.abs(gapPt) > WORD_GAP * size && run.direction !== 'rtl') text += ' ';
    }
    text += run.text;
    previous = run;
  }
  return text.replace(/\s+/g, ' ').trim();
}

function lineOf(runs: readonly TextRun[], widthPt: number): TextLine {
  // Measured from the visible runs only. A whitespace run carries a position and a size like any
  // other, and pdf.js places some at the start of the *next* line — a 16-point space ahead of a
  // heading would otherwise make the line before it 16 points tall.
  const visible = runs.filter((run) => run.text.trim().length > 0);
  const measured = visible.length > 0 ? visible : runs;
  return {
    runs,
    text: textOf(runs, widthPt),
    box: boundsOf(measured),
    fontSizePt: Math.max(...measured.map((run) => run.fontSizePt)),
  };
}

/**
 * The lines on a page, in content order. Lines with no visible text are dropped.
 */
export function linesOf(page: PageText): TextLine[] {
  const lines: TextLine[] = [];
  let current: TextRun[] = [];
  let breakPending = false;

  const close = (): void => {
    if (current.length > 0) {
      const line = lineOf(current, page.widthPt);
      if (line.text.length > 0) lines.push(line);
    }
    current = [];
  };

  for (const run of page.runs) {
    const visible = run.text.trim().length > 0;
    const last = current[current.length - 1];
    if (last !== undefined && visible) {
      const size = Math.max(last.fontSizePt, run.fontSizePt, 1);
      const moved =
        Math.abs(centreY(run.box, page.heightPt) - centreY(last.box, page.heightPt)) >
        SAME_LINE * size;
      const wentBack =
        run.direction === 'ltr' &&
        last.direction === 'ltr' &&
        (run.box.leftFraction - (last.box.leftFraction + last.box.widthFraction)) * page.widthPt <
          -BACKWARDS * size;
      if (breakPending || moved || wentBack) close();
      breakPending = false;
    }
    // pdf.js marks a line's end with an empty run placed where the next line starts. It says
    // where a line ends and nothing else, so it is kept as that signal and not as a run.
    if (run.text.length > 0 && (visible || current.length > 0)) current.push(run);
    if (run.endsLine) breakPending = true;
  }
  close();
  return lines;
}

/**
 * A line's weight, where every visible run on it shares one that was read; `undefined` otherwise.
 *
 * Mixed lines — a bold word inside a sentence — and lines whose weight was not asked for both
 * answer `undefined`, so a change of weight only separates paragraphs where it is the whole line
 * that changed: a bold heading set at body size, directly above its body.
 */
function uniformWeight(line: TextLine): 'bold' | 'regular' | undefined {
  const weights = new Set(line.runs.filter((run) => run.text.trim().length > 0).map((run) => run.weight));
  if (weights.size !== 1) return undefined;
  const [weight] = weights;
  return weight === 'bold' || weight === 'regular' ? weight : undefined;
}

/**
 * The lines grouped into paragraphs.
 *
 * A new paragraph starts where the gap above a line is larger than the line spacing warrants,
 * where the text size changes enough to be a change of role (a heading followed by its body),
 * where a whole line changes weight (a bold heading at body size, followed by its body), or where
 * the next line sits *above* the previous one — a new column, or a block placed out of order.
 */
export function paragraphsOf(lines: readonly TextLine[], page: PageText): TextLine[][] {
  const paragraphs: TextLine[][] = [];
  let current: TextLine[] = [];
  for (const line of lines) {
    const previous = current[current.length - 1];
    if (previous !== undefined) {
      const size = Math.max(previous.fontSizePt, line.fontSizePt, 1);
      const previousBottom = previous.box.bottomFraction * page.heightPt;
      const top = (line.box.bottomFraction + line.box.heightFraction) * page.heightPt;
      const gap = previousBottom - top;
      const resized =
        Math.abs(line.fontSizePt - previous.fontSizePt) >
        SIZE_CHANGE * Math.min(line.fontSizePt, previous.fontSizePt);
      const roseAbove = top > (previous.box.bottomFraction + previous.box.heightFraction) * page.heightPt;
      const reweighted = uniformWeight(previous) !== uniformWeight(line);
      if (gap > PARAGRAPH_GAP * size || resized || roseAbove || reweighted) {
        paragraphs.push(current);
        current = [];
      }
    }
    current.push(line);
  }
  if (current.length > 0) paragraphs.push(current);
  return paragraphs;
}
