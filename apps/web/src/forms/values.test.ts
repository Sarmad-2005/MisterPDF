/**
 * The island's half of FR-119's required-field rule, held to the tool's.
 *
 * `values.ts` repeats two functions from the tools package so that pdf-lib stays out of the page
 * (FR-501). These tests are what make the repetition safe: both are run over the same real form,
 * read by the real reader, with the same values, and must agree on every one.
 */

import { describe, expect, it } from 'vitest';
import type { FieldValue, FormField, FormInventory } from '@misterpdf/tools-client';
import {
  readDocumentForm,
  resultingValues,
  unmetRequired as toolUnmetRequired,
} from '@misterpdf/tools-client';

import { everyFieldForm } from '../../../../packages/tools-client/src/acroform/fixtures.js';

import {
  changedValues,
  fieldsByPage,
  initialValues,
  satisfiesRequired,
  unmetRequired,
} from './values.js';

async function inventory(): Promise<FormInventory> {
  return readDocumentForm(await everyFieldForm());
}

/** The island's map of values with these changes applied. */
function withChanges(fields: readonly FormField[], changes: readonly FieldValue[]): Map<string, FieldValue> {
  const values = new Map(initialValues(fields));
  for (const change of changes) values.set(change.name, change);
  return values;
}

/** Values that test each kind's idea of "required", both ways. */
const CASES: readonly (readonly FieldValue[])[] = Object.freeze([
  [],
  [{ name: 'applicant.name', kind: 'text', text: 'Ayesha' }],
  [{ name: 'applicant.name', kind: 'text', text: '   ' }],
  [{ name: 'agree', kind: 'checkbox', checked: true }],
  [
    { name: 'applicant.name', kind: 'text', text: 'Ayesha' },
    { name: 'agree', kind: 'checkbox', checked: true },
  ],
  [
    { name: 'applicant.name', kind: 'text', text: 'Ayesha' },
    { name: 'agree', kind: 'checkbox', checked: false },
  ],
]);

describe('the island and the tool agree on which required fields are empty', () => {
  it.each(CASES.map((changes, index) => ({ changes, index })))('case $index', async ({ changes }) => {
    const { fields } = await inventory();
    expect(unmetRequired(fields, withChanges(fields, changes))).toEqual(
      toolUnmetRequired(fields, changes),
    );
  });

  it('agree on what each kind of value counts as', async () => {
    // Every value the form starts with, through both definitions of "filled in".
    const { fields } = await inventory();
    const tool = resultingValues(fields, []);
    for (const value of tool.values()) {
      const required: FormField[] = fields.map((field) =>
        field.name === value.name ? { ...field, required: true, readOnly: false } : field,
      );
      expect(satisfiesRequired(value), value.name).toBe(
        toolUnmetRequired(required, []).includes(value.name) === false,
      );
    }
  });
});

describe('what the run is handed', () => {
  it('is nothing, before anything is changed', async () => {
    const { fields } = await inventory();
    expect(changedValues(fields, initialValues(fields))).toEqual([]);
  });

  it('is what was changed, in the form\u2019s order', async () => {
    const { fields } = await inventory();
    const values = withChanges(fields, [
      { name: 'remarks', kind: 'text', text: 'late' },
      { name: 'agree', kind: 'checkbox', checked: true },
    ]);
    expect(changedValues(fields, values).map((value) => value.name)).toEqual(['agree', 'remarks']);
  });

  it('never includes a read-only field', async () => {
    const { fields } = await inventory();
    const values = withChanges(fields, [{ name: 'locked', kind: 'text', text: 'changed' }]);
    expect(changedValues(fields, values)).toEqual([]);
  });

  it('starts from what the document holds, for every fillable field', async () => {
    const { fields } = await inventory();
    const values = initialValues(fields);
    expect(values.get('locked')).toEqual({ name: 'locked', kind: 'text', text: 'fixed' });
    // Signature fields and buttons take no value here.
    expect(values.has('signature')).toBe(false);
    expect(values.has('reset')).toBe(false);
  });
});

describe('grouping by page', () => {
  it('puts each field under the page it is on, pages in order', async () => {
    const { fields } = await inventory();
    const groups = fieldsByPage(fields);
    expect(groups.map((group) => group.pageIndex)).toEqual([0, 1]);
    expect(groups[1]?.fields.map((field) => field.name)).toEqual(['signature', 'remarks']);
  });

  it('puts a field on no page last, rather than leaving it out', async () => {
    const { fields } = await inventory();
    const [first, ...rest] = fields;
    if (first === undefined) return expect.unreachable('no fields');
    const groups = fieldsByPage([{ ...first, widgets: [] }, ...rest]);
    expect(groups.at(-1)).toEqual({ pageIndex: undefined, fields: [{ ...first, widgets: [] }] });
  });
});
