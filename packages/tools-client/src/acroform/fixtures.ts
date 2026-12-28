/**
 * Forms to test against — FR-118, FR-119.
 *
 * Built with pdf-lib's own form API where it has one, and by hand where it does not: pdf-lib
 * cannot create a signature field, and cannot create XFA at all, so those are written as the
 * dictionaries ISO 32000-1 describes. Every document is created with `newDocument`, so none of
 * them carries a producer stamp that would mask the no-stamp proof.
 *
 * In `src` rather than beside one test because the reader's tests and both tools' tests use them.
 */

import { PDFName, PDFString, type PDFDocument } from 'pdf-lib';

import { newDocument } from '../pdf-lib/document.js';

/** Letter, in points. */
const PAGE: readonly [number, number] = [612, 792];

/** A stand-in XFA packet. Its contents are never read; its presence is what is being tested. */
const XFA_PACKET = '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"/>'; // config-exempt: an XML namespace name, never fetched, XFA 3.3 §2

/** Where the hand-built signature field sits on page 2, in points. */
export const SIGNATURE_RECT = Object.freeze({ x: 100, y: 100, width: 200, height: 50 });

/**
 * Add a signature field by hand: a merged field and widget dictionary (ISO 32000-1 12.7.3.1
 * permits the two to share one dictionary), on the page's `/Annots` and the form's `/Fields`.
 */
function addSignatureField(document: PDFDocument, pageIndex: number, name: string): void {
  const page = document.getPage(pageIndex);
  const { x, y, width, height } = SIGNATURE_RECT;
  const field = document.context.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    T: PDFString.of(name),
    Rect: [x, y, x + width, y + height],
    F: 4,
    P: page.ref,
  });
  const ref = document.context.register(field);
  page.node.addAnnot(ref);
  document.getForm().acroForm.addField(ref);
}

/**
 * Put an XFA packet into the form, which is all that makes a form an XFA one.
 *
 * A document carrying one must be saved with `updateFieldAppearances: false`: the default save
 * calls `getForm()`, and pdf-lib's `getForm()` deletes the packet it finds.
 */
function addXfa(document: PDFDocument): void {
  const packet = document.context.register(document.context.stream(XFA_PACKET));
  document.getForm().acroForm.dict.set(PDFName.of('XFA'), packet);
}

/**
 * A two-page form holding every kind of field the reader reports.
 *
 * Page 1: a required text field with an alternate name, a multiline text field, a text field
 * limited to four characters, a read-only text field with a value, a required checkbox, a radio
 * group, a dropdown, an editable dropdown, a multi-select list and a push button.
 * Page 2: a signature field and a text field, so positions are reported per page.
 */
export async function everyFieldDocument(): Promise<PDFDocument> {
  const document = await newDocument();
  const first = document.addPage([...PAGE]);
  const second = document.addPage([...PAGE]);
  const form = document.getForm();

  const name = form.createTextField('applicant.name');
  name.addToPage(first, { x: 50, y: 700, width: 200, height: 20 });
  name.enableRequired();
  name.acroField.dict.set(PDFName.of('TU'), PDFString.of('Full name'));

  const notes = form.createTextField('notes');
  notes.enableMultiline();
  notes.addToPage(first, { x: 50, y: 600, width: 300, height: 80 });

  const code = form.createTextField('code');
  code.setMaxLength(4);
  code.addToPage(first, { x: 50, y: 560, width: 60, height: 20 });

  const locked = form.createTextField('locked');
  locked.setText('fixed');
  locked.enableReadOnly();
  locked.addToPage(first, { x: 150, y: 560, width: 100, height: 20 });

  const agree = form.createCheckBox('agree');
  agree.enableRequired();
  agree.addToPage(first, { x: 50, y: 520, width: 15, height: 15 });

  const colour = form.createRadioGroup('colour');
  colour.addOptionToPage('red', first, { x: 50, y: 480, width: 15, height: 15 });
  colour.addOptionToPage('green', first, { x: 80, y: 480, width: 15, height: 15 });
  colour.addOptionToPage('blue', first, { x: 110, y: 480, width: 15, height: 15 });

  const country = form.createDropdown('country');
  country.setOptions(['Pakistan', 'Portugal', 'Peru']);
  country.addToPage(first, { x: 50, y: 440, width: 150, height: 20 });

  const city = form.createDropdown('city');
  city.setOptions(['Lahore', 'Karachi']);
  city.enableEditing();
  city.addToPage(first, { x: 250, y: 440, width: 150, height: 20 });

  const toppings = form.createOptionList('toppings');
  toppings.setOptions(['cheese', 'olives', 'onion']);
  toppings.enableMultiselect();
  toppings.addToPage(first, { x: 50, y: 340, width: 150, height: 80 });

  const reset = form.createButton('reset');
  reset.addToPage('reset', first, { x: 50, y: 300, width: 60, height: 20 });

  addSignatureField(document, 1, 'signature');

  const remarks = form.createTextField('remarks');
  remarks.addToPage(second, { x: 50, y: 700, width: 200, height: 20 });

  return document;
}

/** The every-field form, saved. */
export async function everyFieldForm(): Promise<Uint8Array> {
  return (await everyFieldDocument()).save();
}

/** The every-field form with an XFA packet beside it: a hybrid. */
export async function hybridForm(): Promise<Uint8Array> {
  const document = await everyFieldDocument();
  addXfa(document);
  return document.save({ updateFieldAppearances: false });
}

/**
 * A pure XFA form: an `/AcroForm` whose only content is the XFA packet, and no fields.
 *
 * What a dynamic XFA form from LiveCycle Designer looks like to anything that is not Acrobat.
 */
export async function xfaOnlyForm(): Promise<Uint8Array> {
  const document = await newDocument();
  document.addPage([...PAGE]);
  addXfa(document);
  return document.save({ updateFieldAppearances: false });
}

/** A form whose only fields are a signature field and a button: nothing FR-119 can fill. */
export async function signatureOnlyForm(): Promise<Uint8Array> {
  const document = await newDocument();
  document.addPage([...PAGE]);
  const second = document.addPage([...PAGE]);
  document.getForm().createButton('reset').addToPage('reset', second, {
    x: 50,
    y: 300,
    width: 60,
    height: 20,
  });
  addSignatureField(document, 1, 'signature');
  return document.save();
}
