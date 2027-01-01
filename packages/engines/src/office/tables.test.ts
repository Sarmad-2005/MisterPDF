/**
 * Recognised tables made into spreadsheet tables (FR-203), against the cases OI-04 found in
 * Docling's reading of a real report: figures as text, a sign split from its value, headers
 * spanning columns, and tables with nothing in them.
 */

import { describe, expect, it } from 'vitest';

import type { RecognisedCell, RecognisedTable } from '../capabilities/layout-reader.js';
import { figureOf, sheetTables } from './tables.js';

const cell = (row: number, column: number, text: string, extra: Partial<RecognisedCell> = {}): RecognisedCell => ({
  row,
  column,
  rowSpan: 1,
  columnSpan: 1,
  text,
  header: false,
  ...extra,
});

const table = (rows: number, columns: number, cells: readonly RecognisedCell[], pageNumber = 1): RecognisedTable => ({
  pageNumber,
  rows,
  columns,
  cells,
});

describe('a figure, as a document writes one', () => {
  it.each([
    ['6,708,958', 6_708_958, { grouped: true, decimals: 0 }],
    ['22434', 22_434, { grouped: false, decimals: 0 }],
    ['0', 0, { grouped: false, decimals: 0 }],
    ['3.25', 3.25, { grouped: false, decimals: 2 }],
    ['1,234.5', 1234.5, { grouped: true, decimals: 1 }],
    ['-173,926', -173_926, { grouped: true }],
    ['\u2212396', -396, {}],
    ['\u2013 12', -12, {}],
    ['+ 165,978', 165_978, { plus: true }],
    ['(1,200)', -1200, { parentheses: true }],
    ['12.5%', 0.125, { percent: true, decimals: 1 }],
    ['$1,000', 1000, { currency: '$', grouped: true }],
    ['€ 3.50', 3.5, { currency: '€', decimals: 2 }],
  ] as const)('%s is %d', (text, value, style) => {
    const figure = figureOf(text);
    expect(figure?.value).toBeCloseTo(value, 10);
    expect(figure?.style).toMatchObject(style);
  });

  it.each([
    ['02134', 'a postal code keeps its leading zero'],
    ['12,34', 'commas not in threes are not grouping'],
    ['1,2345', 'a group of four is not a group'],
    ['0+ 22,434', "two figures run together by the source's text layer"],
    ['(12', 'an unclosed parenthesis'],
    ['-(12)', 'a sign and parentheses at once'],
    ['1234567890123456', 'more digits than a spreadsheet holds exactly'],
    ['12/03/2026', 'a date'],
    ['Q1', 'a label'],
    ['', 'nothing'],
    ['+', 'a sign alone'],
  ])('%s is text: %s', (text) => {
    expect(figureOf(text)).toBeUndefined();
  });
});

describe('a recognised table as a sheet', () => {
  it('makes figures numbers and keeps labels and headers as text', () => {
    const [sheet] = sheetTables([
      table(2, 2, [cell(0, 0, 'Year', { header: true }), cell(0, 1, '2026', { header: true }), cell(1, 0, 'Total'), cell(1, 1, '6,708,958')]),
    ]);
    expect(sheet?.cells.map((c) => c.value)).toEqual([
      { kind: 'text', text: 'Year' },
      // A header is a label, whatever it says.
      { kind: 'text', text: '2026' },
      { kind: 'text', text: 'Total' },
      { kind: 'number', value: 6_708_958, style: expect.objectContaining({ grouped: true }) as unknown },
    ]);
    expect(sheet?.headerRows).toBe(1);
  });

  it('collapses whitespace inside a cell, as a wrapped label reads', () => {
    const [sheet] = sheetTables([table(1, 1, [cell(0, 0, '  Credit Facilities\n LLC: ')])]);
    expect(sheet?.cells[0]?.value).toEqual({ kind: 'text', text: 'Credit Facilities LLC:' });
  });

  it('folds a sign split from its value into the value, and takes out the column it leaves empty', () => {
    const [sheet] = sheetTables([
      table(3, 3, [
        cell(0, 0, 'Reserve balances'),
        cell(0, 1, '+'),
        cell(0, 2, '396'),
        cell(1, 0, 'Currency'),
        cell(1, 1, '-'),
        cell(1, 2, '1,024'),
        cell(2, 0, 'Other'),
        cell(2, 1, ''),
        cell(2, 2, '7'),
      ]),
    ]);
    expect(sheet?.columns).toBe(2);
    const values = sheet?.cells.map((c) => [c.row, c.column, c.value.kind === 'number' ? c.value.value : c.value.text]);
    expect(values).toEqual([
      [0, 0, 'Reserve balances'],
      [0, 1, 396],
      [1, 0, 'Currency'],
      [1, 1, -1024],
      [2, 0, 'Other'],
      [2, 1, 7],
    ]);
    const plus = sheet?.cells[1]?.value;
    expect(plus?.kind === 'number' && plus.style.plus).toBe(true);
  });

  it('leaves a sign beside something that is not a figure alone', () => {
    const [sheet] = sheetTables([table(1, 2, [cell(0, 0, '-'), cell(0, 1, 'n/a')])]);
    expect(sheet?.cells.map((c) => c.value)).toEqual([
      { kind: 'text', text: '-' },
      { kind: 'text', text: 'n/a' },
    ]);
  });

  it('keeps a header spanning columns as one cell, and does not remove a column it spans', () => {
    const [sheet] = sheetTables([
      table(2, 3, [
        cell(0, 0, 'Week ended', { header: true, columnSpan: 3 }),
        cell(1, 0, 'Dec 30'),
        cell(1, 2, '12'),
      ]),
    ]);
    expect(sheet?.columns).toBe(3);
    expect(sheet?.cells[0]).toMatchObject({ row: 0, column: 0, columnSpan: 3, header: true });
  });

  it('drops a cell overlapping one already placed, since a spreadsheet cannot merge both', () => {
    const [sheet] = sheetTables([
      table(2, 2, [cell(0, 0, 'Wide', { columnSpan: 2 }), cell(0, 1, 'Under it'), cell(1, 0, 'Row two')]),
    ]);
    expect(sheet?.cells.map((c) => c.value.kind === 'text' && c.value.text)).toEqual(['Wide', 'Row two']);
  });

  it('counts only whole header rows at the top as headers', () => {
    const [sheet] = sheetTables([
      table(3, 2, [
        cell(0, 0, 'A', { header: true }),
        cell(0, 1, 'B', { header: true }),
        cell(1, 0, 'a', { header: true }),
        cell(1, 1, '1'),
        cell(2, 0, 'b'),
      ]),
    ]);
    expect(sheet?.headerRows).toBe(1);
  });

  it('drops a table with nothing in it, as the deck in OI-04 produced two of', () => {
    const sheets = sheetTables([table(0, 0, []), table(2, 2, [cell(0, 0, ' '), cell(1, 1, '')]), table(1, 1, [cell(0, 0, 'Kept')], 3)]);
    expect(sheets.map((sheet) => sheet.pageNumber)).toEqual([3]);
  });
});
