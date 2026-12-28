/**
 * FR-119's read, on the shared bridge.
 *
 * The protocol is tested once, in `../reads/bridge.test.ts`. What is particular to this read is
 * what counts as an answer, and the list of kinds it duplicates to keep pdf-lib out of the page.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolErrorException } from '@misterpdf/core';
import type { FormInventory } from '@misterpdf/tools-client';

import { FIELD_KINDS, isFormInventory, readFormInWorker } from './read.js';

const INVENTORY: FormInventory = {
  technology: 'acroform',
  pageCount: 1,
  fields: [
    {
      kind: 'checkbox',
      name: 'agree',
      label: 'agree',
      readOnly: false,
      required: true,
      checked: false,
      widgets: [],
    },
  ],
};

let answer: unknown;

class FakeWorker {
  public onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  public onerror: ((event: unknown) => void) | null = null;

  public postMessage(): void {
    const reply = answer;
    queueMicrotask(() => this.onmessage?.({ data: reply } as MessageEvent<unknown>));
  }

  public terminate(): void {
    // Nothing held.
  }
}

beforeEach(() => {
  answer = undefined;
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reading a form', () => {
  it('resolves with the inventory the worker found', async () => {
    answer = { ok: true, value: INVENTORY };
    await expect(readFormInWorker(new Uint8Array([1]))).resolves.toEqual(INVENTORY);
  });

  it('passes on the refusal for an XFA form, feature and all', async () => {
    const error = {
      kind: 'UnsupportedFormat',
      detail: { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' },
    };
    answer = { ok: false, error };
    const thrown = await readFormInWorker(new Uint8Array([1])).catch((e: unknown) => e);
    expect(thrown instanceof ToolErrorException ? thrown.error : undefined).toEqual(error);
  });
});

describe('what counts as an inventory', () => {
  it('accepts one, and refuses what the island could not render', () => {
    expect(isFormInventory(INVENTORY)).toBe(true);
    expect(isFormInventory({ ...INVENTORY, technology: 'livecycle' })).toBe(false);
    expect(isFormInventory({ ...INVENTORY, fields: [{ name: 'x', kind: 'slider' }] })).toBe(false);
    expect(isFormInventory({ ...INVENTORY, fields: 'none' })).toBe(false);
    expect(isFormInventory(null)).toBe(false);
  });

  it('knows the same kinds the reader reports', async () => {
    // A deliberate duplicate, kept in step here: importing the constant would be a value import
    // of the tools package and would put pdf-lib in the page's chunk (FR-501).
    const { FORM_FIELD_KINDS } = await import('@misterpdf/tools-client');
    expect([...FIELD_KINDS]).toEqual([...FORM_FIELD_KINDS]);
  });

  it('accepts what the real reader produces for every kind of field', async () => {
    const { readDocumentForm } = await import('@misterpdf/tools-client');
    const { everyFieldForm } = await import('../../../../packages/tools-client/src/acroform/fixtures.js');
    expect(isFormInventory(await readDocumentForm(await everyFieldForm()))).toBe(true);
  });
});
