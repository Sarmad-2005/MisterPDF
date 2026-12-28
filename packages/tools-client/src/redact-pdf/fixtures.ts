/**
 * Documents to redact — FR-122.
 *
 * Each fixture puts a distinctive string where a real document keeps the thing people redact:
 * in page text, in an OCR layer drawn invisibly over a scan, in a form field's value, in a
 * comment, and in the structure tree's `/ActualText`. The strings are long and unlikely so that
 * finding one anywhere in an output can only mean it survived, and each fixture returns the box
 * that covers its string, measured from the same font metrics that drew it.
 */

import { PDFDocument, PDFName, PDFString, StandardFonts, setTextRenderingMode, TextRenderingMode, type PDFFont, type PDFPage } from 'pdf-lib';

import type { FractionalBox } from '@misterpdf/core';

import { scanLikeJpeg } from '../testing/canvas.js';

/** Strings that must not survive. */
export const SECRET = Object.freeze({
  account: 'ACCOUNT-SECRET-4471-0098',
  second: 'PASSPORT-SECRET-K7731942',
  laterPage: 'LATER-PAGE-SECRET-5531',
  ocr: 'OCR-LAYER-SECRET-2208',
  field: 'FIELD-VALUE-SECRET-6610',
  comment: 'COMMENT-SECRET-3390',
  actualText: 'ACTUAL-TEXT-SECRET-1184',
});

/** Strings drawn on pages nobody redacts, which must survive as selectable text. */
export const KEPT = Object.freeze({
  untouchedPage: 'this page was not redacted',
});

/** A page's size, for turning points into fractions. */
const PAGE = Object.freeze({ width: 400, height: 300 });

/** Breathing room around the drawn string, in points: what a person dragging would leave. */
const MARGIN_PT = 4;

/** Draw `text` at a point, and return the fractional box that covers it. */
function drawCovered(page: PDFPage, font: PDFFont, text: string, x: number, y: number, size = 12): FractionalBox {
  page.drawText(text, { x, y, size, font });
  const width = font.widthOfTextAtSize(text, size);
  const descent = size * 0.25;
  return {
    leftFraction: (x - MARGIN_PT) / PAGE.width,
    bottomFraction: (y - descent - MARGIN_PT) / PAGE.height,
    widthFraction: (width + 2 * MARGIN_PT) / PAGE.width,
    heightFraction: (size + descent + 2 * MARGIN_PT) / PAGE.height,
  };
}

export interface Fixture {
  readonly bytes: Uint8Array;
  /** By page index, the boxes over each secret on that page. */
  readonly boxes: readonly { readonly pageIndex: number; readonly box: FractionalBox }[];
}

async function freshDocument(): Promise<PDFDocument> {
  const document = await PDFDocument.create({ updateMetadata: false });
  document.setTitle('statement for the test suite');
  return document;
}

/** One page, one secret line between two ordinary ones. */
export async function statement(): Promise<Fixture> {
  const document = await freshDocument();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([PAGE.width, PAGE.height]);
  page.drawText('monthly statement', { x: 40, y: 250, size: 16, font });
  const box = drawCovered(page, font, SECRET.account, 40, 150);
  page.drawText('balance carried forward', { x: 40, y: 60, size: 12, font });
  return { bytes: await document.save(), boxes: [{ pageIndex: 0, box }] };
}

/** One page, two secrets, far apart. */
export async function twoSecretsOnOnePage(): Promise<Fixture> {
  const document = await freshDocument();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([PAGE.width, PAGE.height]);
  const first = drawCovered(page, font, SECRET.account, 30, 230);
  page.drawText('Between the two', { x: 30, y: 150, size: 12, font });
  const second = drawCovered(page, font, SECRET.second, 150, 60);
  return {
    bytes: await document.save(),
    boxes: [
      { pageIndex: 0, box: first },
      { pageIndex: 0, box: second },
    ],
  };
}

/** Three pages: secrets on the first and last, an ordinary page between. */
export async function secretsAcrossPages(): Promise<Fixture> {
  const document = await freshDocument();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const first = document.addPage([PAGE.width, PAGE.height]);
  const firstBox = drawCovered(first, font, SECRET.account, 40, 200);
  const middle = document.addPage([PAGE.width, PAGE.height]);
  middle.drawText(KEPT.untouchedPage, { x: 40, y: 150, size: 12, font });
  const last = document.addPage([PAGE.width, PAGE.height]);
  const lastBox = drawCovered(last, font, SECRET.laterPage, 60, 100);
  return {
    bytes: await document.save(),
    boxes: [
      { pageIndex: 0, box: firstBox },
      { pageIndex: 2, box: lastBox },
    ],
  };
}

/**
 * A scanned page: one full-page photograph, and an OCR text layer drawn invisibly over it —
 * which is what scanning software produces, and why a scan's "picture" is often searchable.
 * The secret is in the OCR layer, where nobody looking at the page would see it.
 */
export async function scannedPage(): Promise<Fixture & { readonly scan: Uint8Array }> {
  const document = await freshDocument();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([PAGE.width, PAGE.height]);
  const scan = await scanLikeJpeg(800, 600);
  const image = await document.embedJpg(scan);
  page.drawImage(image, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
  page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  const box = drawCovered(page, font, SECRET.ocr, 50, 120);
  return { bytes: await document.save(), boxes: [{ pageIndex: 0, box }], scan };
}

/** An image-only page with no text layer at all. */
export async function imageOnlyPage(): Promise<Fixture & { readonly scan: Uint8Array }> {
  const document = await freshDocument();
  const page = document.addPage([PAGE.width, PAGE.height]);
  const scan = await scanLikeJpeg(800, 600);
  const image = await document.embedJpg(scan);
  page.drawImage(image, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
  return {
    bytes: await document.save(),
    boxes: [
      {
        pageIndex: 0,
        // The dark band `scanLikeJpeg` draws: x from a tenth to six tenths, around halfway down.
        box: { leftFraction: 0.08, bottomFraction: 0.4, widthFraction: 0.55, heightFraction: 0.12 },
      },
    ],
    scan,
  };
}

/**
 * A page with a form field, a comment and tagged text, all carrying secrets — and a second page
 * with a field that is *not* redacted, whose value must survive.
 */
export async function pageWithHiddenCopies(): Promise<Fixture> {
  const document = await freshDocument();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([PAGE.width, PAGE.height]);
  const other = document.addPage([PAGE.width, PAGE.height]);

  const form = document.getForm();
  const secretField = form.createTextField('account.number');
  secretField.setText(SECRET.field);
  secretField.addToPage(page, { x: 40, y: 200, width: 200, height: 24, font });
  const keptField = form.createTextField('reference');
  keptField.setText('reference that stays');
  keptField.addToPage(other, { x: 40, y: 200, width: 200, height: 24, font });

  // A comment whose text is the secret, placed inside the region.
  const comment = document.context.register(
    document.context.obj({
      Type: 'Annot',
      Subtype: 'Text',
      Rect: [250, 210, 270, 230],
      Contents: PDFString.of(SECRET.comment),
    }),
  );
  page.node.addAnnot(comment);

  // A structure tree whose one element carries the secret as its replacement text.
  const element = document.context.register(
    document.context.obj({ Type: 'StructElem', S: 'P', ActualText: PDFString.of(SECRET.actualText), Pg: page.ref }),
  );
  document.catalog.set(
    PDFName.of('StructTreeRoot'),
    document.context.register(document.context.obj({ Type: 'StructTreeRoot', K: [element] })),
  );
  document.catalog.set(PDFName.of('MarkInfo'), document.context.obj({ Marked: true }));

  return {
    bytes: await document.save(),
    boxes: [
      {
        pageIndex: 0,
        box: { leftFraction: 0.05, bottomFraction: 0.6, widthFraction: 0.7, heightFraction: 0.2 },
      },
    ],
  };
}

/** One page turned a quarter, with the secret drawn on it. */
export async function rotatedStatement(): Promise<Fixture> {
  const fixture = await statement();
  const document = await PDFDocument.load(fixture.bytes, { updateMetadata: false });
  document.getPage(0).node.set(PDFName.of('Rotate'), document.context.obj(90));
  return {
    bytes: await document.save(),
    // The whole page, as shown: whatever rotation does to coordinates, this covers the secret.
    boxes: [{ pageIndex: 0, box: { leftFraction: 0, bottomFraction: 0, widthFraction: 1, heightFraction: 1 } }],
  };
}
