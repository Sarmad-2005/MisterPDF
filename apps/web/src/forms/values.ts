/**
 * What the island holds for each field, and which required ones are still empty — FR-119.
 *
 * ## Why this repeats two functions from the tools package
 *
 * `unmetRequired` and `satisfiesRequired` are in `packages/tools-client/src/fill-pdf-form`, and
 * the tool refuses on them. The island asks the same question to mark the empty required fields
 * before the button is pressed, and importing them would be a value import of the tools package —
 * which is pdf-lib, 420KB, in the page's own chunk for the sake of twenty lines (FR-501). So they
 * are repeated here, and `values.test.ts` runs both over the same form and the same values and
 * asserts they agree, which is what keeps the two in step rather than anybody's care. It is the
 * trade `EMPTY_METADATA` and Protect's password check already make, for the same reason.
 *
 * Everything else here is the island's own: turning a field into the value an input starts with,
 * and working out which values actually changed, so the run is handed only what the person did.
 */

import type { FieldValue, FormField } from '@misterpdf/tools-client';

/** The value an input starts with: what the document holds now. `undefined` for no input. */
export function initialValueOf(field: FormField): FieldValue | undefined {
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

/** Every fillable field's starting value, by name. */
export function initialValues(fields: readonly FormField[]): ReadonlyMap<string, FieldValue> {
  const values = new Map<string, FieldValue>();
  for (const field of fields) {
    const value = initialValueOf(field);
    if (value !== undefined) values.set(field.name, value);
  }
  return values;
}

/** Whether a value satisfies "required" for its kind. Mirrors the tool's; see the heading. */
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

/** Names of required, changeable fields whose value would be empty. Mirrors the tool's. */
export function unmetRequired(
  fields: readonly FormField[],
  values: ReadonlyMap<string, FieldValue>,
): readonly string[] {
  return fields
    .filter((field) => field.required && !field.readOnly)
    .filter((field) => {
      const value = values.get(field.name) ?? initialValueOf(field);
      return value !== undefined && !satisfiesRequired(value);
    })
    .map((field) => field.name);
}

/** Whether two values say the same thing. */
function same(left: FieldValue, right: FieldValue): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * The values the person changed, in the form's own order — what the run is handed.
 *
 * Read-only fields are never included: their inputs are disabled, and the tool would refuse a
 * change to one anyway.
 */
export function changedValues(
  fields: readonly FormField[],
  values: ReadonlyMap<string, FieldValue>,
): readonly FieldValue[] {
  const changed: FieldValue[] = [];
  for (const field of fields) {
    if (field.readOnly) continue;
    const initial = initialValueOf(field);
    const current = values.get(field.name);
    if (initial === undefined || current === undefined) continue;
    if (!same(initial, current)) changed.push(current);
  }
  return changed;
}

/**
 * The fields grouped by the page their first widget is on, pages in order, and the form's own
 * order within each page. Fields on no page come last, under `undefined`: a form can hold a
 * field it never shows, and leaving it out would hide something the person might be asked for.
 */
export function fieldsByPage(
  fields: readonly FormField[],
): readonly { readonly pageIndex: number | undefined; readonly fields: readonly FormField[] }[] {
  const pages = new Map<number | undefined, FormField[]>();
  for (const field of fields) {
    const pageIndex = field.widgets[0]?.pageIndex;
    const group = pages.get(pageIndex) ?? [];
    group.push(field);
    pages.set(pageIndex, group);
  }
  return [...pages.entries()]
    .sort(([left], [right]) =>
      left === undefined ? 1 : right === undefined ? -1 : left - right,
    )
    .map(([pageIndex, group]) => ({ pageIndex, fields: group }));
}
