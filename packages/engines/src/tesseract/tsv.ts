/**
 * Reading the OCR engine's tab-separated layout report into a `Recognition`.
 *
 * One row per element of the page hierarchy, its level in the first column: 1 page,
 * 2 block, 3 paragraph, 4 line, 5 word. Words carry a confidence from 0 to 100; the
 * structural rows carry -1. Coordinates are pixels from the top-left corner.
 *
 * Paragraph and line boxes are rebuilt as the union of their words rather than read from
 * their own rows, so that a box always contains exactly the text it claims to and an empty
 * line the engine found between two paragraphs contributes nothing.
 */

import type { FractionalBox } from '@misterpdf/core';

import {
  recognitionText,
  type Recognition,
  type RecognizedLine,
  type RecognizedParagraph,
  type RecognizedWord,
} from '../capabilities/ocr-engine.js';

const LEVEL_PAGE = 1; // config-exempt: column value defined by the report format
const LEVEL_WORD = 5; // config-exempt: column value defined by the report format
const PERCENT = 100; // config-exempt: confidence is reported as a percentage

interface PixelBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface Row {
  readonly level: number;
  readonly block: number;
  readonly paragraph: number;
  readonly line: number;
  readonly box: PixelBox;
  readonly confidence: number;
  readonly text: string;
}

function rowOf(line: string): Row | undefined {
  const cells = line.split('\t');
  if (cells.length < 12) return undefined;
  const numbers = cells.slice(0, 11).map((cell) => Number.parseFloat(cell));
  if (numbers.some((value) => Number.isNaN(value))) return undefined;
  const [level = 0, , block = 0, paragraph = 0, lineNumber = 0, , left = 0, top = 0, width = 0, height = 0, confidence = -1] =
    numbers;
  return {
    level,
    block,
    paragraph,
    line: lineNumber,
    box: { left, top, right: left + width, bottom: top + height },
    confidence,
    // The text is the last column, and may itself contain nothing but whitespace.
    text: cells.slice(11).join('\t').trim(),
  };
}

function union(boxes: readonly PixelBox[]): PixelBox {
  return {
    left: Math.min(...boxes.map((box) => box.left)),
    top: Math.min(...boxes.map((box) => box.top)),
    right: Math.max(...boxes.map((box) => box.right)),
    bottom: Math.max(...boxes.map((box) => box.bottom)),
  };
}

/** A pixel box as fractions of the page, origin lower-left as `FractionalBox` requires. */
function fractional(box: PixelBox, width: number, height: number): FractionalBox {
  return {
    leftFraction: box.left / width,
    bottomFraction: (height - box.bottom) / height,
    widthFraction: (box.right - box.left) / width,
    heightFraction: (box.bottom - box.top) / height,
  };
}

/** Group consecutive items that share a key, keeping the order they arrived in. */
function groups<T>(items: readonly T[], key: (item: T) => string): readonly (readonly T[])[] {
  const result: T[][] = [];
  let currentKey: string | undefined;
  for (const item of items) {
    const itemKey = key(item);
    const last = result[result.length - 1];
    if (last === undefined || itemKey !== currentKey) result.push([item]);
    else last.push(item);
    currentKey = itemKey;
  }
  return result;
}

/**
 * Parse a report. `undefined` when it has no page row, which means the engine did not
 * produce a report at all rather than that the page was blank.
 */
export function recognitionFromTsv(report: string): Recognition | undefined {
  const rows = report.split(/\r?\n/).map(rowOf).filter((row): row is Row => row !== undefined);
  const page = rows.find((row) => row.level === LEVEL_PAGE);
  if (page === undefined) return undefined;
  const width = page.box.right - page.box.left;
  const height = page.box.bottom - page.box.top;
  if (width <= 0 || height <= 0) return undefined;

  const words = rows.filter((row) => row.level === LEVEL_WORD && row.text.length > 0 && row.confidence >= 0);

  const paragraphs = groups(words, (row) => `${row.block}:${row.paragraph}`).map(
    (paragraphRows): RecognizedParagraph => {
      const lines = groups(paragraphRows, (row) => String(row.line)).map((lineRows): RecognizedLine => {
        const lineWords = lineRows.map(
          (row): RecognizedWord => ({
            text: row.text,
            box: fractional(row.box, width, height),
            confidence: Math.min(Math.max(row.confidence / PERCENT, 0), 1),
          }),
        );
        return {
          text: lineWords.map((word) => word.text).join(' '),
          box: fractional(union(lineRows.map((row) => row.box)), width, height),
          words: lineWords,
        };
      });
      return {
        text: lines.map((line) => line.text).join('\n'),
        box: fractional(union(paragraphRows.map((row) => row.box)), width, height),
        lines,
      };
    },
  );

  return { text: recognitionText(paragraphs), widthPx: width, heightPx: height, paragraphs };
}
