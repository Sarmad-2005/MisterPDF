/**
 * Fill PDF form — FR-119.
 *
 * Write values into a document's AcroForm fields: text, checkboxes, radio groups, dropdowns and
 * lists. A tool is `(buffers, options) => buffers` (INV-1); the field list the island renders
 * from is a *read*, `readFillableForm`, because a tool returns documents and an inventory is not
 * one. See `../acroform/read.ts`.
 *
 * ## The same inventory on both sides
 *
 * The tool reads the form with the same `readFormFields` the island's read used, and refuses with
 * the same `checkFillable`. So the island cannot offer a field the tool will not fill, and a
 * programmatic caller (FR-601) who never ran a read meets the same refusals a person does: an XFA
 * form, a document with no fields, a value the field cannot hold, a required field left empty.
 *
 * ## Every check before any write
 *
 * The values are checked against the inventory as plain data in `values.ts`, and only then
 * written. A refusal therefore leaves nothing half-filled — there is no output at all — and the
 * person is told what to change, rather than handed a document in which three of five fields
 * took and two did not.
 *
 * ## A hybrid form loses its XFA, on purpose
 *
 * A document carrying both an AcroForm and an XFA packet is filled through the AcroForm, and the
 * XFA packet is removed. That is not a side effect being tolerated: a reader that prefers XFA
 * (Acrobat does) would otherwise show the packet's stale values instead of the ones just written,
 * so the person would open their filled form and see it empty. pdf-lib's `getForm()` removes it,
 * which is the outcome wanted; the reasoning is recorded here so that nobody "fixes" it.
 *
 * A pure XFA form, with no AcroForm fields, is refused with `UnsupportedFormat{xfa-form}`. Filling
 * it would produce the input unchanged, which looks like success.
 *
 * ## The appearance is regenerated, in Helvetica
 *
 * A value is only half of a field; the other half is the appearance stream a reader draws. pdf-lib
 * regenerates the appearance of every field it wrote when the document is saved, using the
 * standard Helvetica — so text it cannot encode (anything outside WinAnsi, which includes Urdu) is
 * refused before anything is written, with the same check the overlay tools use. The limitation
 * is the font's, and the route says so.
 *
 * > FR-100, FR-119, FR-601, INV-1, INV-6, UI-10
 */

import type { PDFForm } from 'pdf-lib';
import {
  asFileContent,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  ToolErrorException,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { readFormFields, type FormInventory } from '../acroform/fields.js';
import { checkFillable } from '../acroform/read.js';
import { saveDocument } from '../pdf-lib/document.js';
import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { openSingleDocument } from '../pdf-lib/single.js';
import { checkDrawableText } from '../overlay/text.js';

import { changesNothing, checkValues, type FieldValue } from './values.js';

export type { FieldValue } from './values.js';

/** What filling a form can be told. */
export interface FillPdfFormOptions {
  /**
   * The values to write, by field name. A field not named keeps what it holds, so a caller can
   * fill one field of fifty without restating the other forty-nine.
   */
  readonly values: readonly FieldValue[];
}

/** Write one value. The checks in `values.ts` have already passed. */
function write(form: PDFForm, value: FieldValue): void {
  switch (value.kind) {
    case 'text':
      // An empty string removes the value rather than writing `()`, which some readers show as a
      // field that was filled with nothing and will not reset.
      form.getTextField(value.name).setText(value.text.length === 0 ? undefined : value.text);
      return;
    case 'checkbox':
      if (value.checked) form.getCheckBox(value.name).check();
      else form.getCheckBox(value.name).uncheck();
      return;
    case 'radio':
      if (value.selected === null) form.getRadioGroup(value.name).clear();
      else form.getRadioGroup(value.name).select(value.selected);
      return;
    case 'dropdown':
      if (value.selected.length === 0) form.getDropdown(value.name).clear();
      else form.getDropdown(value.name).select([...value.selected]);
      return;
    case 'listbox':
      if (value.selected.length === 0) form.getOptionList(value.name).clear();
      else form.getOptionList(value.name).select([...value.selected]);
      return;
    default: {
      const unhandled: never = value;
      return unhandled;
    }
  }
}

/** The text a run would draw, for the font check: text values, and typed dropdown entries. */
function drawnText(values: readonly FieldValue[]): string {
  return values
    .flatMap((value) =>
      value.kind === 'text'
        ? [value.text]
        : value.kind === 'dropdown' || value.kind === 'listbox'
          ? value.selected
          : [],
    )
    .join('\n');
}

/** Fill PDF form. */
export const fillPdfForm: ToolModule<FillPdfFormOptions> = defineTool<FillPdfFormOptions>({
  id: 'fill-pdf-form',
  run: async (
    input: ToolInput,
    options: FillPdfFormOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const { document, source } = await openSingleDocument(input, ctx);

    ctx.onProgress({ determinacy: 'indeterminate', stage: 'process' });

    // Read before `getForm()` below, which removes an XFA packet and would hide a pure XFA form.
    let inventory: FormInventory;
    try {
      inventory = readFormFields(document);
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
    }

    const unfillable = checkFillable(inventory);
    if (unfillable !== undefined) throwToolError(unfillable);

    const wrong = checkValues(inventory.fields, options.values);
    if (wrong !== undefined) throwToolError(wrong);

    ctx.signal.throwIfAborted();

    try {
      const form = document.getForm();

      // Once, before any field is written, so a refusal leaves nothing half-filled.
      const unencodable = checkDrawableText(form.getDefaultFont(), drawnText(options.values));
      if (unencodable !== undefined) throwToolError(unencodable);

      const byName = new Map(inventory.fields.map((field) => [field.name, field]));
      for (const value of options.values) {
        ctx.signal.throwIfAborted();
        const field = byName.get(value.name);
        // A value that says what the field already holds is not written: rewriting it would
        // regenerate an appearance the form's author may have drawn by hand, for nothing.
        if (field === undefined || changesNothing(field, value)) continue;
        write(form, value);
      }
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      // A refusal of ours passes through; anything else is pdf-lib meeting a field tree it could
      // read and not write, which is damage.
      if (thrown instanceof ToolErrorException) throwToolError(thrown.error);
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
    }

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(document, ctx);

    return {
      documents: [
        {
          suggestedName: derivedName(stemOf(source.name, source.format), ['filled'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
