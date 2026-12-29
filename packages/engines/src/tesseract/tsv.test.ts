/**
 * Parsing the OCR engine's layout report, from a report of the shape it writes.
 */

import { describe, expect, it } from 'vitest';

import { recognitionFromTsv } from './tsv.js';

const HEADER = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';

const row = (...cells: readonly (number | string)[]): string => cells.join('\t');

/** A 1000 by 500 page: two words on one line, a second paragraph of one word. */
const REPORT = [
  HEADER,
  row(1, 1, 0, 0, 0, 0, 0, 0, 1000, 500, -1, ''),
  row(2, 1, 1, 0, 0, 0, 100, 50, 600, 100, -1, ''),
  row(3, 1, 1, 1, 0, 0, 100, 50, 600, 40, -1, ''),
  row(4, 1, 1, 1, 1, 0, 100, 50, 600, 40, -1, ''),
  row(5, 1, 1, 1, 1, 1, 100, 50, 200, 40, 96.5, 'quarterly'),
  row(5, 1, 1, 1, 1, 2, 350, 50, 350, 40, 91, 'figures'),
  row(3, 1, 1, 2, 0, 0, 100, 200, 300, 50, -1, ''),
  row(4, 1, 1, 2, 1, 0, 100, 200, 300, 50, -1, ''),
  row(5, 1, 1, 2, 1, 1, 100, 200, 300, 50, 88, 'closed'),
  // An empty word the engine sometimes reports: ignored.
  row(5, 1, 1, 2, 1, 2, 420, 200, 10, 50, 95, ' '),
  '',
].join('\n');

describe('recognitionFromTsv', () => {
  const recognition = recognitionFromTsv(REPORT);

  it('reads the page size and text in reading order', () => {
    expect(recognition?.widthPx).toBe(1000);
    expect(recognition?.heightPx).toBe(500);
    expect(recognition?.text).toBe('quarterly figures\n\nclosed');
  });

  it('groups words into lines and lines into paragraphs', () => {
    expect(recognition?.paragraphs.map((paragraph) => paragraph.lines.map((line) => line.text))).toEqual([
      ['quarterly figures'],
      ['closed'],
    ]);
  });

  it('gives boxes as fractions of the page, from its foot, and confidence from 0 to 1', () => {
    const [word] = recognition?.paragraphs[0]?.lines[0]?.words ?? [];
    expect(word?.box).toEqual({ leftFraction: 0.1, bottomFraction: 0.82, widthFraction: 0.2, heightFraction: 0.08 });
    expect(word?.confidence).toBeCloseTo(0.965);
    // The line's box is the union of its words.
    expect(recognition?.paragraphs[0]?.lines[0]?.box).toEqual({
      leftFraction: 0.1,
      bottomFraction: 0.82,
      widthFraction: 0.6,
      heightFraction: 0.08,
    });
  });

  it('reads a blank page as no paragraphs rather than a failure', () => {
    const blank = recognitionFromTsv([HEADER, row(1, 1, 0, 0, 0, 0, 0, 0, 200, 100, -1, '')].join('\n'));
    expect(blank).toEqual({ text: '', widthPx: 200, heightPx: 100, paragraphs: [] });
  });

  it('answers nothing for a report with no page in it', () => {
    expect(recognitionFromTsv(HEADER)).toBeUndefined();
    expect(recognitionFromTsv('')).toBeUndefined();
  });
});
