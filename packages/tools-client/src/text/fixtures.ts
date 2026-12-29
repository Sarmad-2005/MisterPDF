/**
 * Documents with a known text layer — FR-123 to FR-125. Test-only.
 *
 * Built with pdf-lib and the standard fonts, so every word's position and face is known to the
 * test that asserts on it, and with the stamp off so the output-integrity block can tell what a
 * tool added (FR-800 to FR-802).
 */

import { degrees, PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

import { onePixelJpg } from '../pdf-lib/fixtures.js';

/** The article's page, in points. */
export const ARTICLE_PAGE = Object.freeze({ width: 400, height: 600 });

/** Lines of body text, each drawn at 11 points on 14-point leading. */
export const BODY = Object.freeze({
  first: ['the quarter closed with revenue ahead of the plan', 'set in January, and costs held flat.'],
  second: ['two risks remain open and are tracked below.'],
});

function drawLines(page: PDFPage, font: PDFFont, lines: readonly string[], x: number, y: number, size = 11): number {
  let at = y;
  for (const line of lines) {
    page.drawText(line, { x, y: at, size, font });
    at -= size + 3;
  }
  return at;
}

async function fresh(): Promise<PDFDocument> {
  return PDFDocument.create({ updateMetadata: false });
}

/**
 * One page with a title, a section heading, two paragraphs, a bulleted list, a numbered list and
 * a line of code — the structure FR-124 has to recover.
 */
export async function article(): Promise<Uint8Array> {
  const document = await fresh();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const italic = await document.embedFont(StandardFonts.HelveticaOblique);
  const mono = await document.embedFont(StandardFonts.Courier);
  const page = document.addPage([ARTICLE_PAGE.width, ARTICLE_PAGE.height]);

  page.drawText('Quarterly report', { x: 40, y: 540, size: 24, font: bold });
  page.drawText('Summary', { x: 40, y: 500, size: 16, font: bold });
  let y = drawLines(page, regular, BODY.first, 40, 475);
  y -= 14;
  y = drawLines(page, regular, BODY.second, 40, y);
  page.drawText('Noted in passing.', { x: 40, y: y - 14, size: 11, font: italic });
  y -= 42;
  page.drawText('Risks', { x: 40, y, size: 16, font: bold });
  y -= 25;
  // The standard fonts' WinAnsi encoding carries the bullet (U+2022).
  y = drawLines(page, regular, ['\u2022 Supplier delay on the new line', '\u2022 Currency exposure'], 40, y);
  y -= 14;
  y = drawLines(page, regular, ['1. Agree the hedge', '2. Review in March'], 40, y);
  y -= 14;
  page.drawText('total = sum(costs)', { x: 40, y, size: 10, font: mono });
  return document.save();
}

/** Plain lines, one page each. */
export async function pagesOfLines(pages: readonly (readonly string[])[]): Promise<Uint8Array> {
  const document = await fresh();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = document.addPage([400, 600]);
    drawLines(page, font, lines, 40, 560);
  }
  return document.save();
}

/** One line on a page turned a quarter: the box has to come back in the page as shown. */
export async function rotatedPage(): Promise<Uint8Array> {
  const document = await fresh();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([400, 300]);
  page.setRotation(degrees(90));
  page.drawText('turned a quarter', { x: 40, y: 250, size: 12, font });
  return document.save();
}

/** Two columns, drawn left column first, interleaved in height. */
export async function twoColumns(): Promise<Uint8Array> {
  const document = await fresh();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([500, 400]);
  drawLines(page, font, ['left one', 'left two', 'left three'], 40, 350);
  drawLines(page, font, ['right one', 'right two', 'right three'], 280, 350);
  return document.save();
}

/**
 * A scan: one page that is a picture and nothing else. No text layer at all — what a phone
 * camera or a copier without OCR produces.
 */
export async function imageOnlyPdf(pages = 1): Promise<Uint8Array> {
  const document = await fresh();
  const image = await document.embedJpg(onePixelJpg());
  for (let index = 0; index < pages; index += 1) {
    const page = document.addPage([400, 600]);
    page.drawImage(image, { x: 0, y: 0, width: 400, height: 600 });
  }
  return document.save();
}
