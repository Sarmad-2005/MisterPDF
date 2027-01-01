/**
 * Recognised tables made into spreadsheet tables — FR-203.
 *
 * The layout engine reads a table as cells of text, and gets the cells right (OI-04: every
 * figure of H.4.1's 142 data rows, in order). What makes those cells a spreadsheet rather
 * than a picture of one is ours to do, and OI-04 named each piece:
 *
 *   - **Figures are text.** "6,708,958" has to become the number 6708958, or Excel cannot
 *     add the column up. Written with a number format that shows it as the document did:
 *     the grouping, the decimals, a percent sign, a currency symbol, a sign, or parentheses.
 *   - **A sign can be split from its value.** A change column read as "+" in one cell and
 *     "396" in the next becomes +396 in the second; a column left holding nothing after that
 *     is taken out.
 *   - **Headers span.** A header the engine read across two columns stays one merged cell,
 *     rather than being flattened into a dotted name the way a data frame would do it.
 *   - **A table with nothing in it** is dropped, rather than delivered as an empty sheet.
 *
 * What is deliberately left as text: anything the reader might not mean as a quantity. A
 * header, whatever it says ("2026" over a column is a label). A figure with a leading zero
 * ("02134" is a postal code). A run of digits too long for a spreadsheet to hold exactly.
 * Dates, which have too many spellings to guess at without inventing one.
 */

import type { RecognisedCell, RecognisedTable } from '../capabilities/layout-reader.js';

/** How a number is shown: what the document's own text had around its digits. */
export interface NumberStyle {
  readonly grouped: boolean;
  readonly decimals: number;
  readonly percent: boolean;
  /** A currency symbol written before the digits, if there was one. */
  readonly currency?: string;
  /** The document wrote the value with an explicit plus sign. */
  readonly plus: boolean;
  /** The document wrote negative values in parentheses. */
  readonly parentheses: boolean;
}

export type CellValue =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'number'; readonly value: number; readonly style: NumberStyle };

export interface SheetCell {
  readonly row: number;
  readonly column: number;
  readonly rowSpan: number;
  readonly columnSpan: number;
  readonly value: CellValue;
  readonly header: boolean;
}

export interface SheetTable {
  readonly pageNumber: number;
  readonly rows: number;
  readonly columns: number;
  /** Each non-empty cell once, at its top-left position. */
  readonly cells: readonly SheetCell[];
  /** How many rows at the top are headers, to keep in view while scrolling. */
  readonly headerRows: number;
}

/** A value split from its sign: the sign alone in a cell. */
const LONE_SIGN = /^[+\-\u2212\u2013]$/;
const MINUS = /^[-\u2212\u2013]$/;
/**
 * A figure as a document writes one. Digits are grouped by commas in threes or not at all,
 * and a figure that starts with a zero and has more digits before the point is not one.
 */
const FIGURE =
  /^(?<sign>[+\-\u2212\u2013])?\s*(?<open>\()?\s*(?<currency>[$£€¥₹])?\s*(?<digits>[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*|0)(?:\.(?<fraction>\d+))?\s*(?<close>\))?\s*(?<percent>%)?$/u;
/** More significant digits than a spreadsheet's double holds exactly. */
const MAX_DIGITS = 15; // config-exempt: IEEE 754 double precision, what Excel stores a number as

/** The text with its whitespace collapsed, as a cell shows it. */
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The number a cell's text states, or `undefined` if it is not plainly a number. */
export function figureOf(text: string): { readonly value: number; readonly style: NumberStyle } | undefined {
  const match = FIGURE.exec(text);
  const groups = match?.groups;
  if (groups === undefined) return undefined;
  const { sign, open, close, currency, digits = '', fraction = '', percent } = groups;
  if ((open === undefined) !== (close === undefined)) return undefined;
  if (open !== undefined && sign !== undefined) return undefined;
  const bare = digits.replace(/,/g, '');
  if (bare.length + fraction.length > MAX_DIGITS) return undefined;
  const magnitude = Number(fraction === '' ? bare : `${bare}.${fraction}`);
  const negative = open !== undefined || (sign !== undefined && MINUS.test(sign));
  const signed = negative ? -magnitude : magnitude;
  const style: NumberStyle = {
    grouped: digits.includes(','),
    decimals: fraction.length,
    percent: percent !== undefined,
    ...(currency === undefined ? {} : { currency }),
    plus: sign === '+',
    parentheses: open !== undefined,
  };
  // A percentage is stored as the fraction it is, so a spreadsheet's arithmetic on it is
  // right, and shown with the percent format, which multiplies it back for display.
  return { value: percent === undefined ? signed : signed / 100, style };
}

interface Working {
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
  text: string;
  header: boolean;
}

/** Fold each lone sign into the figure to its right, leaving the sign's cell empty. */
function foldSigns(cells: Working[]): void {
  const at = new Map(cells.map((cell) => [`${String(cell.row)}:${String(cell.column)}`, cell]));
  for (const cell of cells) {
    if (cell.header || cell.rowSpan !== 1 || cell.columnSpan !== 1 || !LONE_SIGN.test(cell.text)) continue;
    const right = at.get(`${String(cell.row)}:${String(cell.column + 1)}`);
    if (right === undefined || right.header || right.rowSpan !== 1 || right.columnSpan !== 1) continue;
    const figure = figureOf(right.text);
    if (figure === undefined || figure.value < 0 || figure.style.plus || figure.style.parentheses) continue;
    right.text = `${cell.text}${right.text}`;
    cell.text = '';
  }
}

/**
 * The columns that hold nothing: no cell with text starts in one, and no cell spans across
 * it. Removing one changes no cell's content and no span.
 */
function emptyColumns(cells: readonly Working[], columns: number): ReadonlySet<number> {
  const empty = new Set<number>();
  for (let column = 0; column < columns; column += 1) {
    const used = cells.some(
      (cell) =>
        column >= cell.column &&
        column < cell.column + cell.columnSpan &&
        (cell.text !== '' || cell.columnSpan > 1),
    );
    if (!used) empty.add(column);
  }
  return empty;
}

/** The recognised table as a spreadsheet table, or `undefined` if it holds nothing. */
function sheetTable(table: RecognisedTable): SheetTable | undefined {
  const cells: Working[] = table.cells.map((cell: RecognisedCell) => ({ ...cell, text: tidy(cell.text) }));
  if (!cells.some((cell) => cell.text !== '')) return undefined;
  foldSigns(cells);

  const removed = emptyColumns(cells, table.columns);
  const shift = (column: number): number => column - [...removed].filter((gone) => gone < column).length;
  // A cell overlapping one already placed is dropped: a spreadsheet cannot merge two ranges
  // that share a cell, and Excel refuses the whole file rather than one of them.
  const taken = new Set<string>();
  const kept = cells.filter((cell) => {
    if (cell.text === '') return false;
    const area: string[] = [];
    for (let row = cell.row; row < cell.row + cell.rowSpan; row += 1) {
      for (let column = cell.column; column < cell.column + cell.columnSpan; column += 1) area.push(`${String(row)}:${String(column)}`);
    }
    if (area.some((position) => taken.has(position))) return false;
    for (const position of area) taken.add(position);
    return true;
  });

  const sheetCells: SheetCell[] = kept.map((cell) => {
    const figure = cell.header ? undefined : figureOf(cell.text);
    const value: CellValue = figure === undefined ? { kind: 'text', text: cell.text } : { kind: 'number', ...figure };
    return { row: cell.row, column: shift(cell.column), rowSpan: cell.rowSpan, columnSpan: cell.columnSpan, value, header: cell.header };
  });

  let headerRows = 0;
  while (
    headerRows < table.rows &&
    sheetCells.some((cell) => cell.row === headerRows) &&
    sheetCells.filter((cell) => cell.row === headerRows).every((cell) => cell.header)
  ) {
    headerRows += 1;
  }

  return { pageNumber: table.pageNumber, rows: table.rows, columns: table.columns - removed.size, cells: sheetCells, headerRows };
}

/** The tables worth a sheet each, in the order the engine read them. */
export function sheetTables(tables: readonly RecognisedTable[]): readonly SheetTable[] {
  return tables.map(sheetTable).filter((table): table is SheetTable => table !== undefined);
}
