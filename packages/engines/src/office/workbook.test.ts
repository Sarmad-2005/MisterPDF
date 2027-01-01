/**
 * The workbook FR-203 delivers: well-formed SpreadsheetML, the figures as numbers in the
 * document's own format, and nothing about the software that wrote it (FR-800 to FR-802).
 * That a real spreadsheet reader opens it is checked in `docling.test.ts`, inside the layout
 * image, with openpyxl.
 */

import { describe, expect, it } from 'vitest';

import { NO_PROPERTIES, type DocumentProperties, type W3cDate } from '../capabilities/document-properties.js';
import { packageParts } from '../testing/packages.js';
import type { SheetTable } from './tables.js';
import { sheetTables } from './tables.js';
import { columnName, formatCode, safeSheetNames, workbookOf } from './workbook.js';

const FIGURES: SheetTable = sheetTables([
  {
    pageNumber: 2,
    rows: 3,
    columns: 3,
    cells: [
      { row: 0, column: 0, rowSpan: 1, columnSpan: 3, text: 'Averages & totals <2026>', header: true },
      { row: 1, column: 0, rowSpan: 1, columnSpan: 1, text: 'Reserves', header: false },
      { row: 1, column: 1, rowSpan: 1, columnSpan: 1, text: '6,708,958', header: false },
      { row: 1, column: 2, rowSpan: 1, columnSpan: 1, text: '12.5%', header: false },
      { row: 2, column: 0, rowSpan: 1, columnSpan: 1, text: 'Change', header: false },
      { row: 2, column: 1, rowSpan: 1, columnSpan: 1, text: '(1,200)', header: false },
      { row: 2, column: 2, rowSpan: 1, columnSpan: 1, text: '+396', header: false },
    ],
  },
])[0] as SheetTable;

const text = (bytes: Uint8Array, part: string): string => packageParts(bytes).get(part)?.content.toString('utf8') ?? '';

describe('the workbook', () => {
  const book = workbookOf({ tables: [FIGURES, FIGURES], sheetNames: ['Page 2 table 1', 'Page 2 table 2'], properties: NO_PROPERTIES });

  it('has exactly the parts a spreadsheet needs, and no extended properties to name a writer in', () => {
    expect([...packageParts(book).keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
  });

  it('dates every entry at the ZIP epoch, never the moment of conversion (FR-802)', () => {
    for (const [, part] of packageParts(book)) {
      expect(part.time).toBe(0);
      expect(part.date).toBe((0 << 9) | (1 << 5) | 1);
    }
  });

  it('names one sheet per table, in order', () => {
    expect(text(book, 'xl/workbook.xml')).toContain('<sheet name="Page 2 table 1" sheetId="1" r:id="rId1"/><sheet name="Page 2 table 2" sheetId="2" r:id="rId2"/>');
  });

  it('writes figures as numbers, with a format showing them as the document did', () => {
    const sheet = text(book, 'xl/worksheets/sheet1.xml');
    const styles = text(book, 'xl/styles.xml');
    expect(sheet).toMatch(/<c r="B2" s="(\d+)"><v>6708958<\/v><\/c>/);
    expect(sheet).toMatch(/<c r="C2" s="\d+"><v>0.125<\/v><\/c>/);
    expect(sheet).toMatch(/<c r="B3" s="\d+"><v>-1200<\/v><\/c>/);
    expect(sheet).toMatch(/<c r="C3" s="\d+"><v>396<\/v><\/c>/);
    expect(styles).toContain('formatCode="#,##0"');
    expect(styles).toContain('formatCode="0.0%"');
    expect(styles).toContain('formatCode="#,##0;(#,##0)"');
    expect(styles).toContain('formatCode="&quot;+&quot;0;-0;0"');
    // Each format once, however many sheets use it.
    expect(styles.match(/formatCode="#,##0"/g)).toHaveLength(1);
  });

  it('writes text escaped, a spanning header merged and bold, and the header row frozen', () => {
    const sheet = text(book, 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Averages &amp; totals &lt;2026&gt;</t></is></c>');
    expect(sheet).toContain('<mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells>');
    expect(sheet).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
  });

  it('holds the PDF\'s own properties and nothing else (FR-800)', () => {
    const properties: DocumentProperties = { title: 'Weekly report', author: 'Statistics unit', created: '2026-12-30T16:30:00Z' as W3cDate };
    const core = text(workbookOf({ tables: [FIGURES], sheetNames: ['Page 2 table 1'], properties }), 'docProps/core.xml');
    expect(core).toContain('<dc:title>Weekly report</dc:title>');
    expect(core).toContain('<dc:creator>Statistics unit</dc:creator>');
    expect(core).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-30T16:30:00Z</dcterms:created>');
    expect(core).not.toContain('dcterms:modified');
    expect(core).not.toContain('lastModifiedBy');
  });
});

describe('the pieces of a sheet', () => {
  it.each([
    [0, 'A'],
    [25, 'Z'],
    [26, 'AA'],
    [51, 'AZ'],
    [701, 'ZZ'],
    [702, 'AAA'],
  ])('column %d is %s', (column, name) => {
    expect(columnName(column)).toBe(name);
  });

  it('formats a currency and decimals as the document wrote them', () => {
    expect(formatCode({ grouped: true, decimals: 2, percent: false, currency: '$', plus: false, parentheses: false })).toBe('"$"#,##0.00');
  });

  it('makes sheet names Excel accepts: no forbidden characters, at most 31, none alike', () => {
    const names = safeSheetNames(['a/b:c', 'x'.repeat(40), 'Same', 'same', '', "'quoted'"]);
    expect(names[0]).toBe('a b c');
    expect(names[1]).toHaveLength(31);
    expect(names[2]).toBe('Same');
    expect(names[3]).toBe('same (2)');
    expect(names[4]).toBe('5');
    expect(names[5]).toBe('quoted');
    for (const name of names) expect(name.length).toBeLessThanOrEqual(31);
  });
});
