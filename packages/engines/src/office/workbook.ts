/**
 * Writing a spreadsheet — FR-203, FR-800 to FR-802.
 *
 * An `.xlsx` of one sheet per table, written here rather than by an engine, because the only
 * thing an engine would add is its own name. The parts are the fewest SpreadsheetML (ECMA-376)
 * needs: the workbook, its sheets, the styles the number formats need, and the core
 * properties. There is no extended-properties part, which is where a writer names itself and
 * its version, and the core properties hold what the PDF said about itself and nothing else.
 * Every ZIP entry is dated at the ZIP epoch (FR-802).
 *
 * Strings are written inline in each cell rather than through a shared-string table. Excel,
 * LibreOffice and Numbers all read them, and it keeps each sheet's text in that sheet.
 */

import type { DocumentProperties } from '../capabilities/document-properties.js';
import { corePropertiesXml, packageOf, xmlText } from './package.js';
import type { NumberStyle, SheetCell, SheetTable } from './tables.js';

const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'; // config-exempt: SpreadsheetML namespace name, never fetched
const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'; // config-exempt: OOXML relationships namespace name, never fetched
const PACKAGE_RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'; // config-exempt: OPC relationships namespace name, never fetched
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types'; // config-exempt: OPC content types namespace name, never fetched
const OFFICE_DOCUMENT_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument'; // config-exempt: OOXML relationship type name
const CORE_PROPERTIES_REL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties'; // config-exempt: OPC relationship type name
const WORKSHEET_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet'; // config-exempt: OOXML relationship type name
const STYLES_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles'; // config-exempt: OOXML relationship type name

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** The first number format identifier a workbook may define; lower ones are built in. */
const FIRST_CUSTOM_FORMAT = 164; // config-exempt: ECMA-376 Part 1, 18.8.30
/** The most characters a cell can hold. */
const MAX_CELL_CHARACTERS = 32_767; // config-exempt: Excel's cell limit
/** The longest sheet name, and the characters a sheet name cannot contain. */
const MAX_SHEET_NAME = 31; // config-exempt: Excel's sheet name limit
const SHEET_NAME_FORBIDDEN = /[\\/?*[\]:]/g;
/** Column widths, in characters: at least a short figure, at most a readable line. */
const WIDTH = { least: 8, most: 60, padding: 2 } as const; // config-exempt: layout of the written sheet, not a limit on input

export interface WorkbookRequest {
  readonly tables: readonly SheetTable[];
  /** One name per table, in order. Made safe and unique here. */
  readonly sheetNames: readonly string[];
  /** What the input document said about itself; the core properties become exactly this. */
  readonly properties: DocumentProperties;
}

/** `A`, `B`, … `Z`, `AA`: a zero-based column as a spreadsheet names it. */
export function columnName(column: number): string {
  let name = '';
  for (let rest = column + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
}

const reference = (row: number, column: number): string => `${columnName(column)}${String(row + 1)}`;

/** The format code that shows a number as the document wrote it. */
export function formatCode(style: NumberStyle): string {
  let digits = style.grouped ? '#,##0' : '0';
  if (style.decimals > 0) digits += `.${'0'.repeat(style.decimals)}`;
  if (style.percent) digits += '%';
  if (style.currency !== undefined) digits = `"${style.currency}"${digits}`;
  if (style.parentheses) return `${digits};(${digits})`;
  if (style.plus) return `"+"${digits};-${digits};${digits}`;
  return digits;
}

/** Sheet names Excel accepts: no forbidden characters, at most 31, and no two alike. */
export function safeSheetNames(names: readonly string[]): readonly string[] {
  const taken = new Set<string>();
  return names.map((name, index) => {
    const base = name.replace(SHEET_NAME_FORBIDDEN, ' ').replace(/^'+|'+$/g, '').trim().slice(0, MAX_SHEET_NAME) || String(index + 1);
    let candidate = base;
    for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) {
      const suffix = ` (${String(n)})`;
      candidate = base.slice(0, MAX_SHEET_NAME - suffix.length) + suffix;
    }
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/** The styles part: the default, bold for headers, and one style per number format used. */
function stylesXml(formats: readonly string[]): string {
  const numberFormats = formats
    .map((code, index) => `<numFmt numFmtId="${String(FIRST_CUSTOM_FORMAT + index)}" formatCode="${xmlText(code)}"/>`)
    .join('');
  const numberStyles = formats
    .map((_, index) => `<xf numFmtId="${String(FIRST_CUSTOM_FORMAT + index)}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`)
    .join('');
  return [
    XML_DECLARATION,
    `<styleSheet xmlns="${SPREADSHEET_NS}">`,
    formats.length === 0 ? '' : `<numFmts count="${String(formats.length)}">${numberFormats}</numFmts>`,
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>',
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>',
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    `<cellXfs count="${String(2 + formats.length)}">`,
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
    numberStyles,
    '</cellXfs>',
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
    '</styleSheet>',
  ].join('');
}

const HEADER_STYLE = 1;

/** One cell's element. */
function cellXml(cell: SheetCell, styleOf: (code: string) => number): string {
  const at = reference(cell.row, cell.column);
  if (cell.value.kind === 'number') {
    return `<c r="${at}" s="${String(styleOf(formatCode(cell.value.style)))}"><v>${String(cell.value.value)}</v></c>`;
  }
  const style = cell.header ? ` s="${String(HEADER_STYLE)}"` : '';
  const text = xmlText(cell.value.text.slice(0, MAX_CELL_CHARACTERS));
  return `<c r="${at}" t="inlineStr"${style}><is><t xml:space="preserve">${text}</t></is></c>`;
}

/** How wide each column is: its longest single-column cell, within bounds. */
function widths(table: SheetTable): readonly number[] {
  const longest = new Array<number>(table.columns).fill(0);
  for (const cell of table.cells) {
    if (cell.columnSpan !== 1) continue;
    const shown = cell.value.kind === 'text' ? cell.value.text.length : String(cell.value.value).length + 2;
    longest[cell.column] = Math.max(longest[cell.column] ?? 0, shown);
  }
  return longest.map((length) => Math.min(WIDTH.most, Math.max(WIDTH.least, length + WIDTH.padding)));
}

function sheetXml(table: SheetTable, styleOf: (code: string) => number): string {
  const rows = new Map<number, SheetCell[]>();
  for (const cell of [...table.cells].sort((a, b) => a.row - b.row || a.column - b.column)) {
    const row = rows.get(cell.row) ?? [];
    row.push(cell);
    rows.set(cell.row, row);
  }
  const data = [...rows.entries()]
    .map(([row, cells]) => `<row r="${String(row + 1)}">${cells.map((cell) => cellXml(cell, styleOf)).join('')}</row>`)
    .join('');
  const merged = table.cells
    .filter((cell) => cell.rowSpan > 1 || cell.columnSpan > 1)
    .map((cell) => `<mergeCell ref="${reference(cell.row, cell.column)}:${reference(cell.row + cell.rowSpan - 1, cell.column + cell.columnSpan - 1)}"/>`);
  const frozen =
    table.headerRows > 0 && table.headerRows < table.rows
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${String(table.headerRows)}" topLeftCell="${reference(table.headerRows, 0)}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : '';
  const columns = widths(table)
    .map((width, index) => `<col min="${String(index + 1)}" max="${String(index + 1)}" width="${String(width)}" customWidth="1"/>`)
    .join('');
  return [
    XML_DECLARATION,
    `<worksheet xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}">`,
    frozen,
    columns === '' ? '' : `<cols>${columns}</cols>`,
    `<sheetData>${data}</sheetData>`,
    merged.length === 0 ? '' : `<mergeCells count="${String(merged.length)}">${merged.join('')}</mergeCells>`,
    '</worksheet>',
  ].join('');
}

/** The workbook as an `.xlsx`: one sheet per table, nothing about the software that wrote it. */
export function workbookOf(request: WorkbookRequest): Uint8Array {
  const formats: string[] = [];
  const styleOf = (code: string): number => {
    let index = formats.indexOf(code);
    if (index === -1) index = formats.push(code) - 1;
    return 2 + index;
  };
  const sheets = request.tables.map((table) => sheetXml(table, styleOf));
  const names = safeSheetNames(request.tables.map((_, index) => request.sheetNames[index] ?? String(index + 1)));

  const sheetParts = sheets.map((content, index) => ({ name: `xl/worksheets/sheet${String(index + 1)}.xml`, content }));
  const workbook = [
    XML_DECLARATION,
    `<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}"><sheets>`,
    names.map((name, index) => `<sheet name="${xmlText(name)}" sheetId="${String(index + 1)}" r:id="rId${String(index + 1)}"/>`).join(''),
    '</sheets></workbook>',
  ].join('');
  const workbookRelationships = [
    XML_DECLARATION,
    `<Relationships xmlns="${PACKAGE_RELATIONSHIP_NS}">`,
    sheets.map((_, index) => `<Relationship Id="rId${String(index + 1)}" Type="${WORKSHEET_REL}" Target="worksheets/sheet${String(index + 1)}.xml"/>`).join(''),
    `<Relationship Id="rId${String(sheets.length + 1)}" Type="${STYLES_REL}" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('');
  const rootRelationships = [
    XML_DECLARATION,
    `<Relationships xmlns="${PACKAGE_RELATIONSHIP_NS}">`,
    `<Relationship Id="rId1" Type="${OFFICE_DOCUMENT_REL}" Target="xl/workbook.xml"/>`,
    `<Relationship Id="rId2" Type="${CORE_PROPERTIES_REL}" Target="docProps/core.xml"/>`,
    '</Relationships>',
  ].join('');
  const contentTypes = [
    XML_DECLARATION,
    `<Types xmlns="${CONTENT_TYPES_NS}">`,
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    sheets
      .map((_, index) => `<Override PartName="/xl/worksheets/sheet${String(index + 1)}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join(''),
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '</Types>',
  ].join('');

  return packageOf([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRelationships },
    { name: 'docProps/core.xml', content: corePropertiesXml(request.properties) },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelationships },
    // The styles after the sheets are written, because writing them is what collects the formats.
    ...sheetParts,
    { name: 'xl/styles.xml', content: stylesXml(formats) },
  ]);
}
