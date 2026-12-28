/**
 * Whether a value can go into a field — FR-119.
 *
 * Every check the tool makes before it writes anything, as functions over the reader's inventory
 * and the caller's values. Nothing here touches pdf-lib: the inventory already says what each
 * field accepts, and deciding against plain data means a refusal happens before the document is
 * changed at all, so a run never leaves a form half-filled.
 *
 * ## One kind for every refusal, and why that is enough
 *
 * `InvalidInput{text-value}` throughout. A value too long for its field, an option the list does
 * not offer, a read-only field asked to change, a required field left empty: each is answered by
 * the same correction — change what you entered — and the taxonomy's message says exactly that.
 * The island never reaches most of these, because it renders the constraints as the inputs'
 * own (a `maxlength`, a `<select>` that offers only the options, a disabled read-only field) and
 * marks a required field before the button is pressed. They are here for the programmatic caller
 * (FR-601), who is better served by `invalid_input` than by a form filled with something its
 * author forbade.
 *
 * ## What "required" asks of each kind
 *
 * ISO 32000-1 12.7.3.1 says a required field "shall have a value at the time it is exported by a
 * submit-form action", and leaves what counts as a value to the kind. Text: something other than
 * nothing. A choice: at least one option chosen. A radio group: a button on. A checkbox: checked —
 * because a required checkbox is, in every form anyone has filled in, the box saying "I agree",
 * and "Off" satisfying it would make the flag mean nothing.
 *
 * ## INV-6
 *
 * Field names and values are the user's document and the user's typing. They are compared here
 * and never put into an error: every refusal below carries an enumerated expectation and nothing
 * else.
 */

import { createError, type ToolError } from '@misterpdf/core';

import type { FormField } from '../acroform/fields.js';

/**
 * One value for one field, named by its fully qualified name.
 *
 * Discriminated by kind, and the kind must match the field's: a caller that sends a checkbox's
 * value for a text field has misread the form, and writing `true` as text would be honouring the
 * mistake rather than reporting it.
 */
export type FieldValue =
  | { readonly name: string; readonly kind: 'text'; readonly text: string }
  | { readonly name: string; readonly kind: 'checkbox'; readonly checked: boolean }
  /** `null` turns every button in the group off. */
  | { readonly name: string; readonly kind: 'radio'; readonly selected: string | null }
  | { readonly name: string; readonly kind: 'dropdown'; readonly selected: readonly string[] }
  | { readonly name: string; readonly kind: 'listbox'; readonly selected: readonly string[] };

/** The refusal every check below makes. See the heading for why there is one. */
function refused(): ToolError {
  return createError('InvalidInput', { expectation: 'text-value' });
}

/** Whether two lists hold the same values in the same order. */
function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** What the field holds now, in the shape a `FieldValue` would carry it. */
function currentValueOf(field: FormField): FieldValue | undefined {
  switch (field.kind) {
    case 'text':
      return { name: field.name, kind: 'text', text: field.value };
    case 'checkbox':
      return { name: field.name, kind: 'checkbox', checked: field.checked };
    case 'radio':
      return { name: field.name, kind: 'radio', selected: field.selected };
    case 'dropdown':
      return { name: field.name, kind: 'dropdown', selected: field.selected };
    case 'listbox':
      return { name: field.name, kind: 'listbox', selected: field.selected };
    case 'signature':
    case 'button':
      return undefined;
    default: {
      const unhandled: never = field;
      return unhandled;
    }
  }
}

/** Whether a value says what the field already holds. */
export function changesNothing(field: FormField, value: FieldValue): boolean {
  const current = currentValueOf(field);
  if (current === undefined || current.kind !== value.kind) return false;
  switch (value.kind) {
    case 'text':
      return current.kind === 'text' && current.text === value.text;
    case 'checkbox':
      return current.kind === 'checkbox' && current.checked === value.checked;
    case 'radio':
      return current.kind === 'radio' && current.selected === value.selected;
    case 'dropdown':
    case 'listbox':
      return (
        (current.kind === 'dropdown' || current.kind === 'listbox') &&
        sameList(current.selected, value.selected)
      );
    default: {
      const unhandled: never = value;
      return unhandled;
    }
  }
}

/** A choice from a list: every option offered, unless the list is editable; one unless multi. */
function checkChoice(
  selected: readonly string[],
  options: readonly string[],
  multiSelect: boolean,
  editable: boolean,
): ToolError | undefined {
  if (selected.length > 1 && !multiSelect) return refused();
  if (new Set(selected).size !== selected.length) return refused();
  // An editable combo box takes one typed value that is not on the list; pdf-lib writes it as the
  // field's value, which is what ISO 32000-1 12.7.4.4 says an edit field holds.
  if (editable && selected.length === 1) return undefined;
  return selected.every((option) => options.includes(option)) ? undefined : refused();
}

/**
 * Refuse a value its field cannot take, or answer `undefined`.
 *
 * A value that changes nothing is always accepted, including for a read-only field: the island
 * sends every field's value as it stands, and a caller echoing the document back should not be
 * refused for it.
 */
export function checkValue(field: FormField, value: FieldValue): ToolError | undefined {
  if (field.kind !== value.kind) return refused();
  if (changesNothing(field, value)) return undefined;
  if (field.readOnly) return refused();

  switch (value.kind) {
    case 'text':
      if (field.kind !== 'text') return refused();
      // Counted in characters, as a reader counts `/MaxLen`, rather than in UTF-16 units.
      if (field.maxLength !== null && [...value.text].length > field.maxLength) return refused();
      // A single-line field cannot hold a line break; a reader would draw it as a glyph or drop it.
      if (!field.multiline && /[\r\n]/u.test(value.text)) return refused();
      return undefined;
    case 'checkbox':
      return undefined;
    case 'radio':
      if (field.kind !== 'radio') return refused();
      return value.selected === null || field.options.includes(value.selected)
        ? undefined
        : refused();
    case 'dropdown':
      if (field.kind !== 'dropdown') return refused();
      return checkChoice(value.selected, field.options, field.multiSelect, field.editable);
    case 'listbox':
      if (field.kind !== 'listbox') return refused();
      return checkChoice(value.selected, field.options, field.multiSelect, false);
    default: {
      const unhandled: never = value;
      return unhandled;
    }
  }
}

/** Whether a value satisfies "required" for its kind. See the heading. */
export function satisfiesRequired(value: FieldValue): boolean {
  switch (value.kind) {
    case 'text':
      return value.text.trim().length > 0;
    case 'checkbox':
      return value.checked;
    case 'radio':
      return value.selected !== null;
    case 'dropdown':
    case 'listbox':
      return value.selected.some((option) => option.trim().length > 0);
    default: {
      const unhandled: never = value;
      return unhandled;
    }
  }
}

/**
 * The value each fillable field will hold once `values` is applied: the caller's where it gave
 * one, and the document's own where it did not.
 *
 * Exported because the island asks the same question to mark which required fields are still
 * empty, and must ask it the same way.
 */
export function resultingValues(
  fields: readonly FormField[],
  values: readonly FieldValue[],
): ReadonlyMap<string, FieldValue> {
  const given = new Map(values.map((value) => [value.name, value]));
  const resulting = new Map<string, FieldValue>();
  for (const field of fields) {
    const value = given.get(field.name) ?? currentValueOf(field);
    if (value !== undefined) resulting.set(field.name, value);
  }
  return resulting;
}

/**
 * The names of required fields that would be left empty, in the form's own order.
 *
 * Read-only fields are left out: a person cannot be asked to fill something they are not allowed
 * to change, and a form that marks a field both required and read-only has a defect its author
 * has to fix.
 */
export function unmetRequired(
  fields: readonly FormField[],
  values: readonly FieldValue[],
): readonly string[] {
  const resulting = resultingValues(fields, values);
  return fields
    .filter((field) => field.required && !field.readOnly)
    .filter((field) => {
      const value = resulting.get(field.name);
      return value !== undefined && !satisfiesRequired(value);
    })
    .map((field) => field.name);
}

/**
 * Refuse a set of values the form cannot take, or answer `undefined`. Every check, in order:
 * names that do not exist or repeat, values their fields cannot hold, required fields left empty.
 */
export function checkValues(
  fields: readonly FormField[],
  values: readonly FieldValue[],
): ToolError | undefined {
  const byName = new Map(fields.map((field) => [field.name, field]));
  const seen = new Set<string>();

  for (const value of values) {
    if (seen.has(value.name)) return refused();
    seen.add(value.name);

    const field = byName.get(value.name);
    if (field === undefined) return refused();
    const wrong = checkValue(field, value);
    if (wrong !== undefined) return wrong;
  }

  return unmetRequired(fields, values).length > 0 ? refused() : undefined;
}
