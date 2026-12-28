/**
 * The AcroForm reader — FR-119, FR-118.
 *
 * Against real documents built by `fixtures.ts`. What is asserted is what the islands render
 * from: the kind of each field, its constraints, its current value, and where its widgets are.
 */

import { PDFArray, PDFDict, PDFName } from 'pdf-lib';
import { ToolErrorException, type ToolError } from '@misterpdf/core';
import { describe, expect, it } from 'vitest';

import { loadDocument } from '../pdf-lib/document.js';
import {
  encryptedPdf,
  headerOnly,
  notAPdf,
  onePagePdf,
  truncatedPdf,
} from '../pdf-lib/fixtures.js';
import { recordingContext } from '../testing/harness.js';
import { asFileContent } from '@misterpdf/core';

import { FILLABLE_FIELD_KINDS, FORM_FIELD_KINDS, type FormField, type FormInventory } from './fields.js';
import {
  everyFieldDocument,
  everyFieldForm,
  hybridForm,
  SIGNATURE_RECT,
  signatureOnlyForm,
  xfaOnlyForm,
} from './fixtures.js';
import { checkFillable, readDocumentForm, readFillableForm } from './read.js';

/** The field of this name, or a failed assertion. */
function field(inventory: FormInventory, name: string): FormField {
  const found = inventory.fields.find((candidate) => candidate.name === name);
  if (found === undefined) return expect.unreachable(`no field named ${name}`);
  return found;
}

/** The refusal a read rejected with, or `undefined`. */
async function refusal(pending: Promise<unknown>): Promise<ToolError | undefined> {
  const thrown = await pending.then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

describe('reading every kind of field', () => {
  it('reports each field with its kind', async () => {
    const inventory = await readDocumentForm(await everyFieldForm());
    expect(inventory.technology).toBe('acroform');
    expect(inventory.pageCount).toBe(2);

    const kinds = Object.fromEntries(inventory.fields.map((entry) => [entry.name, entry.kind]));
    expect(kinds).toEqual({
      'applicant.name': 'text',
      notes: 'text',
      code: 'text',
      locked: 'text',
      agree: 'checkbox',
      colour: 'radio',
      country: 'dropdown',
      city: 'dropdown',
      toppings: 'listbox',
      reset: 'button',
      signature: 'signature',
      remarks: 'text',
    });
    // Every kind the reader can report appears, so a kind added to the union without a fixture
    // shows up here rather than going untested.
    expect(new Set(Object.values(kinds))).toEqual(new Set(FORM_FIELD_KINDS));
  });

  it('reports the constraints the island renders', async () => {
    const inventory = await readDocumentForm(await everyFieldForm());

    expect(field(inventory, 'applicant.name')).toMatchObject({ required: true, readOnly: false });
    expect(field(inventory, 'notes')).toMatchObject({ kind: 'text', multiline: true, maxLength: null });
    expect(field(inventory, 'code')).toMatchObject({ kind: 'text', maxLength: 4, multiline: false });
    expect(field(inventory, 'locked')).toMatchObject({ readOnly: true, value: 'fixed' });
    expect(field(inventory, 'agree')).toMatchObject({ kind: 'checkbox', required: true, checked: false });
    expect(field(inventory, 'colour')).toMatchObject({
      kind: 'radio',
      options: ['red', 'green', 'blue'],
      selected: null,
    });
    expect(field(inventory, 'country')).toMatchObject({
      kind: 'dropdown',
      options: ['Pakistan', 'Portugal', 'Peru'],
      selected: [],
      editable: false,
      multiSelect: false,
    });
    expect(field(inventory, 'city')).toMatchObject({ kind: 'dropdown', editable: true });
    expect(field(inventory, 'toppings')).toMatchObject({
      kind: 'listbox',
      options: ['cheese', 'olives', 'onion'],
      multiSelect: true,
    });
    expect(field(inventory, 'signature')).toMatchObject({ kind: 'signature', signed: false });
  });

  it('reports the values a field already holds', async () => {
    const document = await everyFieldDocument();
    const form = document.getForm();
    form.getTextField('applicant.name').setText('Ayesha');
    form.getCheckBox('agree').check();
    form.getRadioGroup('colour').select('green');
    form.getDropdown('country').select('Peru');
    form.getOptionList('toppings').select(['cheese', 'onion']);

    const inventory = await readDocumentForm(await document.save());
    expect(field(inventory, 'applicant.name')).toMatchObject({ value: 'Ayesha' });
    expect(field(inventory, 'agree')).toMatchObject({ checked: true });
    expect(field(inventory, 'colour')).toMatchObject({ selected: 'green' });
    expect(field(inventory, 'country')).toMatchObject({ selected: ['Peru'] });
    expect(field(inventory, 'toppings')).toMatchObject({ selected: ['cheese', 'onion'] });
  });

  it('labels a field with the name its author gave it, or its own name', async () => {
    const inventory = await readDocumentForm(await everyFieldForm());
    expect(field(inventory, 'applicant.name').label).toBe('Full name');
    expect(field(inventory, 'notes').label).toBe('notes');
  });

  it('answers with plain data that survives the worker boundary', async () => {
    // The inventory crosses `postMessage` to the island (DC-06). Anything that does not survive a
    // structured clone — a pdf-lib object, a function — would arrive as something else.
    const inventory = await readDocumentForm(await everyFieldForm());
    expect(structuredClone(inventory)).toEqual(inventory);
  });

  it('names the five kinds FR-119 fills, and not the other two', () => {
    expect([...FILLABLE_FIELD_KINDS]).toEqual(['text', 'checkbox', 'radio', 'dropdown', 'listbox']);
  });
});

describe('where each field is', () => {
  it('reports widget positions as fractions of the page', async () => {
    const inventory = await readDocumentForm(await everyFieldForm());
    const [widget] = field(inventory, 'applicant.name').widgets;
    expect(widget?.pageIndex).toBe(0);
    expect(widget?.box.leftFraction).toBeCloseTo(50 / 612);
    expect(widget?.box.bottomFraction).toBeCloseTo(700 / 792);
    expect(widget?.box.widthFraction).toBeCloseTo(200 / 612);
    expect(widget?.box.heightFraction).toBeCloseTo(20 / 792);
  });

  it('reports the page each widget is on', async () => {
    const inventory = await readDocumentForm(await everyFieldForm());
    expect(field(inventory, 'remarks').widgets.map((entry) => entry.pageIndex)).toEqual([1]);

    const [signature] = field(inventory, 'signature').widgets;
    expect(signature?.pageIndex).toBe(1);
    expect(signature?.box.leftFraction).toBeCloseTo(SIGNATURE_RECT.x / 612);
    expect(signature?.box.widthFraction).toBeCloseTo(SIGNATURE_RECT.width / 612);
  });

  it('reports one widget per radio button', async () => {
    const inventory = await readDocumentForm(await everyFieldForm());
    expect(field(inventory, 'colour').widgets).toHaveLength(3);
  });

  it('finds a widget that does not say which page it is on', async () => {
    // `/P` is optional (ISO 32000-1 12.5.2). Without it the page's `/Annots` is the only record.
    const document = await everyFieldDocument();
    const widget = document.getForm().getTextField('remarks').acroField.getWidgets()[0];
    widget?.dict.delete(PDFName.of('P'));

    const inventory = await readDocumentForm(await document.save());
    expect(field(inventory, 'remarks').widgets.map((entry) => entry.pageIndex)).toEqual([1]);
  });

  it('leaves out a widget that is on no page, rather than failing the read', async () => {
    const document = await everyFieldDocument();
    const page = document.getPage(1);
    const widget = document.getForm().getTextField('remarks').acroField.getWidgets()[0];
    widget?.dict.delete(PDFName.of('P'));
    // Off the page's annotations as well: an orphan.
    const annots = page.node.lookup(PDFName.of('Annots'), PDFArray);
    const ref = widget === undefined ? undefined : document.context.getObjectRef(widget.dict);
    const index = annots.asArray().findIndex((entry) => entry === ref);
    annots.remove(index);

    const inventory = await readDocumentForm(await document.save());
    expect(field(inventory, 'remarks').widgets).toEqual([]);
  });

  it('measures against the crop box, as the overlay tools do', async () => {
    const document = await everyFieldDocument();
    document.getPage(0).setCropBox(50, 0, 562, 792);

    const inventory = await readDocumentForm(await document.save());
    const [widget] = field(inventory, 'applicant.name').widgets;
    // The field's left edge is the crop box's left edge.
    expect(widget?.box.leftFraction).toBeCloseTo(0);
    expect(widget?.box.widthFraction).toBeCloseTo(200 / 562);
  });
});

describe('the form technology', () => {
  it('says there is no form where there is none', async () => {
    const inventory = await readDocumentForm(await onePagePdf());
    expect(inventory).toEqual({ technology: 'none', pageCount: 1, fields: [] });
  });

  it('does not give a document without a form a form by reading it', async () => {
    // `getForm()` creates an /AcroForm. A read that called it would be a write.
    const bytes = await onePagePdf();
    const document = await loadDocument(asFileContent(bytes), recordingContext().ctx);
    await readDocumentForm(bytes);
    expect(document.catalog.has(PDFName.of('AcroForm'))).toBe(false);
  });

  it('tells a pure XFA form from a hybrid one', async () => {
    expect((await readDocumentForm(await xfaOnlyForm())).technology).toBe('xfa');

    const hybrid = await readDocumentForm(await hybridForm());
    expect(hybrid.technology).toBe('hybrid');
    expect(hybrid.fields.length).toBeGreaterThan(0);
  });
});

describe('what FR-119 refuses', () => {
  it('refuses a pure XFA form with UnsupportedFormat, naming the feature', async () => {
    expect(await refusal(readFillableForm(await xfaOnlyForm()))).toEqual({
      kind: 'UnsupportedFormat',
      detail: { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' },
    });
  });

  it('refuses a document with no form fields, naming that instead', async () => {
    expect(await refusal(readFillableForm(await onePagePdf()))).toMatchObject({
      kind: 'UnsupportedFormat',
      detail: { feature: 'no-form-fields' },
    });
  });

  it('refuses a form with nothing in it to fill', async () => {
    // A signature field and a button: a form, and nothing FR-119 can put a value into.
    expect(await refusal(readFillableForm(await signatureOnlyForm()))).toMatchObject({
      kind: 'UnsupportedFormat',
      detail: { feature: 'no-form-fields' },
    });
  });

  it('accepts a hybrid form, whose AcroForm fields are real', async () => {
    const inventory = await readFillableForm(await hybridForm());
    expect(inventory.technology).toBe('hybrid');
    expect(checkFillable(inventory)).toBeUndefined();
  });

  it('does not refuse what Sign can still use', async () => {
    // Sign reads the same documents and must not inherit FR-119's refusals.
    await expect(readDocumentForm(await xfaOnlyForm())).resolves.toBeDefined();
    await expect(readDocumentForm(await signatureOnlyForm())).resolves.toBeDefined();
  });
});

describe('documents the reader cannot open', () => {
  it('asks for the password of an encrypted document', async () => {
    expect((await refusal(readDocumentForm(await encryptedPdf())))?.kind).toBe('PasswordRequired');
  });

  it('calls a damaged document damaged', async () => {
    expect((await refusal(readDocumentForm(await truncatedPdf())))?.kind).toBe('CorruptDocument');
    expect((await refusal(readDocumentForm(headerOnly())))?.kind).toBe('CorruptDocument');
  });

  it('refuses bytes that are not a PDF with a kind, not a crash', async () => {
    expect(await refusal(readDocumentForm(notAPdf()))).toBeDefined();
  });

  it('calls a damaged field tree damaged', async () => {
    // `/Fields` pointing at something that is not a field dictionary.
    const document = await everyFieldDocument();
    const acroForm = document.catalog.lookup(PDFName.of('AcroForm'), PDFDict);
    acroForm.set(PDFName.of('Fields'), document.context.obj([42]));
    // Saved without regenerating appearances, which would walk the same broken tree.
    const damaged = await document.save({ updateFieldAppearances: false });

    expect((await refusal(readDocumentForm(damaged)))?.kind).toBe('CorruptDocument');
  });

  it('stops when the read is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(readDocumentForm(await everyFieldForm(), controller.signal)).rejects.toThrow();
  });
});
