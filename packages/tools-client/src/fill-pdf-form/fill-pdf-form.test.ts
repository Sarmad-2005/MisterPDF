/**
 * Fill PDF form — FR-119.
 *
 * The six cases Batch E names — the happy path, a malformed PDF, an encrypted PDF, a PDF with no
 * form fields, an XFA form that must fail with `UnsupportedFormat` rather than produce nothing,
 * and a form with every supported field type — and then the constraints the island renders as
 * its inputs' own, which a programmatic caller (FR-601) can break and the tool must refuse.
 *
 * Evidence is read back out of the output with the same reader the island uses, and where the
 * claim is about what a reader will *show*, out of the widget's appearance stream: a value
 * written without a regenerated appearance is a form that looks empty in every reader that
 * trusts the appearance, which is most of them.
 */

import { describe, expect, it } from 'vitest';
import { decodePDFRawStream, PDFRawStream, PDFRef, type PDFDocument } from 'pdf-lib';
import { asFileContent, ToolErrorException, type ToolError, type ToolOutput } from '@misterpdf/core';

import type { FormField, FormInventory } from '../acroform/fields.js';
import {
  everyFieldDocument,
  everyFieldForm,
  hybridForm,
  signatureOnlyForm,
  xfaOnlyForm,
} from '../acroform/fixtures.js';
import { readDocumentForm } from '../acroform/read.js';
import { loadDocument } from '../pdf-lib/document.js';
import {
  encryptedPdf,
  headerOnly,
  notAPdf,
  onePagePdf,
  truncatedPdf,
} from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';

import { fillPdfForm, type FieldValue } from './fill-pdf-form.js';

/** What it takes to satisfy the every-field form's two required fields. */
const REQUIRED: readonly FieldValue[] = Object.freeze([
  { name: 'applicant.name', kind: 'text', text: 'Ayesha Khan' },
  { name: 'agree', kind: 'checkbox', checked: true },
]);

/** One value for every fillable kind, on top of the required ones. */
const EVERY_KIND: readonly FieldValue[] = Object.freeze([
  ...REQUIRED,
  { name: 'notes', kind: 'text', text: 'first line\nsecond line' },
  { name: 'code', kind: 'text', text: 'AB12' },
  { name: 'colour', kind: 'radio', selected: 'green' },
  { name: 'country', kind: 'dropdown', selected: ['Peru'] },
  { name: 'city', kind: 'dropdown', selected: ['Multan'] },
  { name: 'toppings', kind: 'listbox', selected: ['cheese', 'onion'] },
  { name: 'remarks', kind: 'text', text: 'on the second page' },
]);

async function fill(
  bytes: Uint8Array,
  values: readonly FieldValue[],
  name = 'application.pdf',
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return fillPdfForm.run(inputOf([document_(bytes, name)]), { values }, ctx);
}

async function refusal(
  bytes: Uint8Array,
  values: readonly FieldValue[] = REQUIRED,
): Promise<ToolError | undefined> {
  const thrown = await fill(bytes, values).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

function bytesOf(output: ToolOutput): Uint8Array {
  const bytes = output.documents[0]?.bytes;
  if (bytes === undefined) return expect.unreachable('the tool produced no document');
  return bytes;
}

function field(inventory: FormInventory, name: string): FormField {
  const found = inventory.fields.find((candidate) => candidate.name === name);
  if (found === undefined) return expect.unreachable(`no field named ${name}`);
  return found;
}

async function reopened(output: ToolOutput): Promise<PDFDocument> {
  return loadDocument(asFileContent(bytesOf(output)), recordingContext().ctx);
}

/**
 * The text a text field's first widget draws: what a reader shows.
 *
 * pdf-lib writes the shown text as hex strings (`<4179…> Tj`), so the operands are decoded
 * rather than the stream searched for the words, which would find nothing either way.
 */
function appearanceOf(document: PDFDocument, name: string): string {
  const widget = document.getForm().getTextField(name).acroField.getWidgets()[0];
  const normal = widget?.getNormalAppearance();
  const stream = normal instanceof PDFRef ? document.context.lookup(normal) : normal;
  if (!(stream instanceof PDFRawStream)) return expect.unreachable('no appearance stream');
  const operators = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
  return [...operators.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/gu)]
    .map(([, hex = '']) =>
      String.fromCharCode(...(hex.match(/../gu) ?? []).map((pair) => Number.parseInt(pair, 16))),
    )
    .join('\n');
}

const INVALID = { kind: 'InvalidInput', detail: { expectation: 'text-value' } };

describe('filling a form', () => {
  it('writes a value of every supported kind', async () => {
    const inventory = await readDocumentForm(bytesOf(await fill(await everyFieldForm(), EVERY_KIND)));

    expect(field(inventory, 'applicant.name')).toMatchObject({ value: 'Ayesha Khan' });
    expect(field(inventory, 'notes')).toMatchObject({ value: 'first line\nsecond line' });
    expect(field(inventory, 'code')).toMatchObject({ value: 'AB12' });
    expect(field(inventory, 'agree')).toMatchObject({ checked: true });
    expect(field(inventory, 'colour')).toMatchObject({ selected: 'green' });
    expect(field(inventory, 'country')).toMatchObject({ selected: ['Peru'] });
    expect(field(inventory, 'city')).toMatchObject({ selected: ['Multan'] });
    expect(field(inventory, 'toppings')).toMatchObject({ selected: ['cheese', 'onion'] });
    expect(field(inventory, 'remarks')).toMatchObject({ value: 'on the second page' });
  });

  it('regenerates the appearance, so a reader shows what was written', async () => {
    const document = await reopened(await fill(await everyFieldForm(), EVERY_KIND));
    expect(appearanceOf(document, 'applicant.name')).toContain('Ayesha Khan');
    expect(appearanceOf(document, 'remarks')).toContain('on the second page');
  });

  it('leaves a field it was not given alone', async () => {
    const document = await everyFieldDocument();
    document.getForm().getTextField('remarks').setText('already here');
    const inventory = await readDocumentForm(bytesOf(await fill(await document.save(), REQUIRED)));
    expect(field(inventory, 'remarks')).toMatchObject({ value: 'already here' });
  });

  it('empties a field given an empty value, and clears a choice given none', async () => {
    const document = await everyFieldDocument();
    const form = document.getForm();
    form.getTextField('notes').setText('to be removed');
    form.getRadioGroup('colour').select('red');
    form.getOptionList('toppings').select(['olives']);

    const inventory = await readDocumentForm(
      bytesOf(
        await fill(await document.save(), [
          ...REQUIRED,
          { name: 'notes', kind: 'text', text: '' },
          { name: 'colour', kind: 'radio', selected: null },
          { name: 'toppings', kind: 'listbox', selected: [] },
        ]),
      ),
    );
    expect(field(inventory, 'notes')).toMatchObject({ value: '' });
    expect(field(inventory, 'colour')).toMatchObject({ selected: null });
    expect(field(inventory, 'toppings')).toMatchObject({ selected: [] });
  });

  it('returns a form, still fillable, rather than flattening it', async () => {
    const inventory = await readDocumentForm(bytesOf(await fill(await everyFieldForm(), REQUIRED)));
    expect(inventory.technology).toBe('acroform');
    expect(inventory.fields).toHaveLength(12);
  });

  it('names the output after the input', async () => {
    const output = await fill(await everyFieldForm(), REQUIRED, 'tax return.pdf');
    expect(output.documents[0]?.suggestedName).toBe('tax return-filled.pdf');
  });

  it('reports progress through the run', async () => {
    const { ctx, progress } = recordingContext();
    await fillPdfForm.run(inputOf([document_(await everyFieldForm())]), { values: REQUIRED }, ctx);
    expect(progress.map((report) => report.stage)).toEqual(['load', 'process', 'assemble']);
  });
});

describe('documents it cannot fill', () => {
  it('refuses a pure XFA form with UnsupportedFormat, rather than returning it unchanged', async () => {
    expect(await refusal(await xfaOnlyForm(), [])).toEqual({
      kind: 'UnsupportedFormat',
      detail: { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' },
    });
  });

  it('refuses a document with no form fields', async () => {
    expect(await refusal(await onePagePdf(), [])).toEqual({
      kind: 'UnsupportedFormat',
      detail: { detected: 'pdf', accepted: ['pdf'], feature: 'no-form-fields' },
    });
  });

  it('refuses a form with nothing in it to fill', async () => {
    expect(await refusal(await signatureOnlyForm(), [])).toMatchObject({
      kind: 'UnsupportedFormat',
      detail: { feature: 'no-form-fields' },
    });
  });

  it('asks for the password of an encrypted document', async () => {
    expect((await refusal(await encryptedPdf(), []))?.kind).toBe('PasswordRequired');
  });

  it('calls a malformed document damaged', async () => {
    expect((await refusal(await truncatedPdf(), []))?.kind).toBe('CorruptDocument');
    expect((await refusal(headerOnly(), []))?.kind).toBe('CorruptDocument');
  });

  it('refuses bytes that are not a PDF with a kind, not a crash', async () => {
    expect(await refusal(notAPdf(), [])).toBeDefined();
  });

  it('fills a hybrid form through its AcroForm, and removes the XFA readers would show instead', async () => {
    const output = await fill(await hybridForm(), REQUIRED);
    const inventory = await readDocumentForm(bytesOf(output));
    expect(field(inventory, 'applicant.name')).toMatchObject({ value: 'Ayesha Khan' });
    // Not 'hybrid' any more: the stale XFA packet a reader would prefer is gone.
    expect(inventory.technology).toBe('acroform');
  });
});

describe('values a field cannot take', () => {
  it('refuses a required field left empty, and fills once it is not', async () => {
    expect(await refusal(await everyFieldForm(), [])).toEqual(INVALID);
    expect(
      await refusal(await everyFieldForm(), [{ name: 'agree', kind: 'checkbox', checked: true }]),
    ).toEqual(INVALID);
    // Whitespace is not an answer.
    expect(
      await refusal(await everyFieldForm(), [
        { name: 'applicant.name', kind: 'text', text: '   ' },
        { name: 'agree', kind: 'checkbox', checked: true },
      ]),
    ).toEqual(INVALID);
    expect(await refusal(await everyFieldForm(), REQUIRED)).toBeUndefined();
  });

  it('counts a required field the document already filled as filled', async () => {
    const document = await everyFieldDocument();
    document.getForm().getTextField('applicant.name').setText('from the document');
    document.getForm().getCheckBox('agree').check();
    expect(await refusal(await document.save(), [])).toBeUndefined();
  });

  it('refuses a change to a read-only field, and accepts it echoed back unchanged', async () => {
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'locked', kind: 'text', text: 'changed' },
      ]),
    ).toEqual(INVALID);
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'locked', kind: 'text', text: 'fixed' },
      ]),
    ).toBeUndefined();
  });

  it('refuses text longer than the field allows, counting characters', async () => {
    const values = (text: string): FieldValue[] => [...REQUIRED, { name: 'code', kind: 'text', text }];
    expect(await refusal(await everyFieldForm(), values('ABCDE'))).toEqual(INVALID);
    expect(await refusal(await everyFieldForm(), values('ABCD'))).toBeUndefined();
  });

  it('refuses a line break in a single-line field', async () => {
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'remarks', kind: 'text', text: 'one\ntwo' },
      ]),
    ).toEqual(INVALID);
  });

  it('refuses an option the list does not offer, unless the list is editable', async () => {
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'country', kind: 'dropdown', selected: ['Poland'] },
      ]),
    ).toEqual(INVALID);
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'colour', kind: 'radio', selected: 'purple' },
      ]),
    ).toEqual(INVALID);
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'city', kind: 'dropdown', selected: ['Quetta'] },
      ]),
    ).toBeUndefined();
  });

  it('refuses several choices where the field takes one', async () => {
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'country', kind: 'dropdown', selected: ['Peru', 'Portugal'] },
      ]),
    ).toEqual(INVALID);
  });

  it('refuses a value of the wrong kind for its field', async () => {
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'notes', kind: 'checkbox', checked: true },
      ]),
    ).toEqual(INVALID);
  });

  it('refuses a field the form does not have, and a field named twice', async () => {
    expect(
      await refusal(await everyFieldForm(), [...REQUIRED, { name: 'nope', kind: 'text', text: 'x' }]),
    ).toEqual(INVALID);
    expect(
      await refusal(await everyFieldForm(), [
        ...REQUIRED,
        { name: 'notes', kind: 'text', text: 'a' },
        { name: 'notes', kind: 'text', text: 'b' },
      ]),
    ).toEqual(INVALID);
  });

  it('refuses text the font cannot draw, before writing anything', async () => {
    // Urdu is outside WinAnsi. Written anyway, it would be a field of empty boxes.
    expect(
      await refusal(await everyFieldForm(), [
        { name: 'applicant.name', kind: 'text', text: 'عائشہ' },
        { name: 'agree', kind: 'checkbox', checked: true },
      ]),
    ).toEqual(INVALID);
  });

  it('carries none of the value it refused in the refusal', async () => {
    // INV-6: the refusal is an enumerated expectation and nothing else.
    const error = await refusal(await everyFieldForm(), [
      ...REQUIRED,
      { name: 'code', kind: 'text', text: 'SECRET-VALUE' },
    ]);
    expect(JSON.stringify(error)).not.toContain('SECRET');
    expect(JSON.stringify(error)).not.toContain('code');
  });
});

describe('cancellation', () => {
  it('stops when cancelled, rather than finishing', async () => {
    const controller = new AbortController();
    const { ctx } = recordingContext(controller.signal);
    controller.abort();
    await expect(
      fillPdfForm.run(inputOf([document_(await everyFieldForm())]), { values: REQUIRED }, ctx),
    ).rejects.toThrow();
  });
});

describeToolInvariants({
  directory: 'fill-pdf-form',
  shared: ['acroform', 'pdf-lib', 'overlay'],
  run: async () => fill(await everyFieldForm(), EVERY_KIND),
  refuse: () => refusal(notAPdf(), []),
});
