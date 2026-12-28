/**
 * Finding the box a document set aside for a signature — FR-118.
 *
 * The positioning half of the AcroForm reader, for Sign: given a signature field's name, which
 * page it is on and where. The same `placesOf` the reader uses, so the box Sign fits a signature
 * into is the box the island showed, measured the same way.
 *
 * Through pdf-lib's low-level `PDFAcroForm` and never `getForm()`, because `getForm()` deletes an
 * XFA packet as a side effect: signing one box of a hybrid form must not quietly take away the
 * form data the rest of it depends on.
 */

import { PDFAcroSignature, type PDFDocument } from 'pdf-lib';

import { placesOf, type WidgetPlace } from './fields.js';

/**
 * Where the named signature field's first widget is, or `undefined` if the document has no
 * signature field of that name or the field appears on no page.
 *
 * The first widget, because a signature field with several widgets is a field shown in several
 * places, and signing means signing it once; a caller wanting another place gives a position.
 */
export function findSignatureField(document: PDFDocument, name: string): WidgetPlace | undefined {
  const acroForm = document.catalog.getAcroForm();
  if (acroForm === undefined) return undefined;

  const pages = document.getPages();
  for (const [field] of acroForm.getAllFields()) {
    if (!(field instanceof PDFAcroSignature)) continue;
    if (field.getFullyQualifiedName() !== name) continue;
    return placesOf(field, document, pages)[0];
  }
  return undefined;
}
