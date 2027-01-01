/**
 * PDFs with ruled tables in them, for the layout engine's suites (FR-203).
 *
 * Drawn the way a report generator draws a table: Helvetica text placed in a grid, a rule
 * around every cell, a shaded header row in bold, a heading above. Written by hand, uncompressed, so a suite knows exactly
 * what is on each page and needs nothing fetched or converted to make one.
 */

import { deflateSync } from 'node:zlib';

export interface TablePage {
  /** A line of text above the table, as a report's section heading. */
  readonly heading?: string;
  /** The table, row by row; the first row is its header. Empty for a page with no table. */
  readonly rows: readonly (readonly string[])[];
  /** A paragraph of running text under the table. */
  readonly paragraph?: string;
  /** Draw a picture (a grey gradient) between the heading and the table. */
  readonly picture?: boolean;
  /** A line at the foot of the page, as a running footer is. */
  readonly footer?: string;
  /** Draw the page's number at the foot, centred. */
  readonly pageNumber?: boolean;
}

const PAGE = { width: 612, height: 792, margin: 72 } as const; // config-exempt: US Letter in points, a fixture's page
const FONT_SIZE = 10;
const ROW_HEIGHT = 18;
/** Helvetica's average advance at 10 pt is about 5.5 pt; cells get room for their longest text. */
const CHARACTER_WIDTH = 5.6;
const CELL_PADDING = 6;
/**
 * The narrowest a column is drawn. Docling does not find a table of three short columns
 * 150 points wide at all, with four rows or eight (OI-04); report tables are wider, and
 * that is the case the suites are about. The narrow miss is recorded, not tested around.
 */
const MIN_COLUMN_WIDTH = 96;
/** The header row's shading, as a report generator draws it: light grey. */
const HEADER_GREY = 0.85;
const PICTURE = { width: 64, height: 48 } as const;

const escaped = (text: string): string => text.replace(/[\\()]/g, (c) => `\\${c}`);

/** A page's drawing: heading, picture, table and paragraph, top to bottom, then its foot. */
function drawing(page: TablePage, number: number): string {
  const ops: string[] = [];
  let y = PAGE.height - PAGE.margin;
  if (page.heading !== undefined) {
    ops.push(`BT /F2 14 Tf ${PAGE.margin} ${y} Td (${escaped(page.heading)}) Tj ET`);
    y -= 30;
  }
  if (page.picture === true) {
    ops.push(`q ${PICTURE.width * 3} 0 0 ${PICTURE.height * 3} ${PAGE.margin} ${y - PICTURE.height * 3} cm /Im0 Do Q`);
    y -= PICTURE.height * 3 + 24;
  }
  if (page.rows.length > 0) {
    const columns = Math.max(...page.rows.map((row) => row.length));
    const widths = Array.from({ length: columns }, (_, column) =>
      Math.max(MIN_COLUMN_WIDTH, Math.max(...page.rows.map((row) => (row[column] ?? '').length)) * CHARACTER_WIDTH + CELL_PADDING * 2),
    );
    const total = widths.reduce((sum, width) => sum + width, 0);
    ops.push(`q ${HEADER_GREY} g ${PAGE.margin} ${(y - ROW_HEIGHT).toFixed(1)} ${total.toFixed(1)} ${ROW_HEIGHT} re f Q`);
    ops.push('0.5 w');
    page.rows.forEach((row, index) => {
      let x = PAGE.margin;
      const top = y - index * ROW_HEIGHT;
      const font = index === 0 ? '/F2' : '/F1';
      widths.forEach((width, column) => {
        ops.push(`${x.toFixed(1)} ${(top - ROW_HEIGHT).toFixed(1)} ${width.toFixed(1)} ${ROW_HEIGHT} re S`);
        const text = row[column] ?? '';
        if (text !== '') ops.push(`BT ${font} ${FONT_SIZE} Tf ${(x + CELL_PADDING).toFixed(1)} ${(top - 13).toFixed(1)} Td (${escaped(text)}) Tj ET`);
        x += width;
      });
    });
    y -= page.rows.length * ROW_HEIGHT + 30;
  }
  if (page.paragraph !== undefined) {
    ops.push(`BT /F1 ${FONT_SIZE} Tf ${PAGE.margin} ${y} Td (${escaped(page.paragraph)}) Tj ET`);
  }
  const foot = PAGE.margin / 2;
  if (page.footer !== undefined) ops.push(`BT /F1 8 Tf ${PAGE.margin} ${foot} Td (${escaped(page.footer)}) Tj ET`);
  if (page.pageNumber === true) ops.push(`BT /F1 8 Tf ${PAGE.width / 2} ${foot} Td (${String(number)}) Tj ET`);
  return ops.join('\n');
}

/** A grey gradient, as the picture on a page that has one. */
function gradient(): Uint8Array {
  const data = new Uint8Array(PICTURE.width * PICTURE.height);
  for (let row = 0; row < PICTURE.height; row += 1) {
    for (let column = 0; column < PICTURE.width; column += 1) data[row * PICTURE.width + column] = Math.round((column / PICTURE.width) * 255);
  }
  return deflateSync(data);
}

/** The pages as one PDF, with `info` as its information dictionary. */
export function tablePdf(pages: readonly TablePage[], info: Readonly<Record<string, string>> = {}): Uint8Array {
  const enc = new TextEncoder();
  const objects: Uint8Array[] = [];
  const add = (body: Uint8Array | string): number => {
    objects.push(typeof body === 'string' ? enc.encode(body) : body);
    return objects.length;
  };
  const stream = (dictionary: string, data: Uint8Array): Uint8Array =>
    Uint8Array.from([...enc.encode(`<< ${dictionary} /Length ${data.length} >>\nstream\n`), ...data, ...enc.encode('\nendstream')]);

  const catalog = add('');
  const tree = add('');
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const picture = add(
    stream(`/Type /XObject /Subtype /Image /Width ${PICTURE.width} /Height ${PICTURE.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, gradient()),
  );
  const kids = pages.map((page, index) => {
    const contents = add(stream('', enc.encode(drawing(page, index + 1))));
    return add(
      `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> /XObject << /Im0 ${picture} 0 R >> >> /Contents ${contents} 0 R >>`,
    );
  });
  objects[catalog - 1] = enc.encode(`<< /Type /Catalog /Pages ${tree} 0 R >>`);
  objects[tree - 1] = enc.encode(`<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const entries = Object.entries(info);
  const infoRef = entries.length === 0 ? undefined : add(`<< ${entries.map(([key, value]) => `/${key} (${escaped(value)})`).join(' ')} >>`);

  const chunks: Uint8Array[] = [enc.encode('%PDF-1.7\n')];
  let size = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(size);
    const framed = Uint8Array.from([...enc.encode(`${index + 1} 0 obj\n`), ...body, ...enc.encode('\nendobj\n')]);
    chunks.push(framed);
    size += framed.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${infoRef === undefined ? '' : ` /Info ${infoRef} 0 R`} >>\nstartxref\n${size}\n%%EOF\n`;
  chunks.push(enc.encode(xref + trailer));
  const out = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
