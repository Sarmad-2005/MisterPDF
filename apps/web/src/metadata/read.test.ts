/**
 * FR-121's read, on the shared bridge.
 *
 * The protocol — transfer, teardown, cancellation, failure — is tested once, in
 * `../reads/bridge.test.ts`. What is particular to this read is what counts as an answer, and the
 * empty value it duplicates from the tools package to keep pdf-lib out of the page's chunk.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolErrorException } from '@misterpdf/core';
import type { DocumentMetadata } from '@misterpdf/tools-client';

import { EMPTY_METADATA, isMetadata, readMetadataInWorker } from './read.js';

const METADATA: DocumentMetadata = Object.freeze({
  title: 'a title',
  author: 'a person',
  subject: 'a subject',
  keywords: 'one, two',
});

/** What the next worker answers with. */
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

describe('reading a document\u2019s metadata', () => {
  it('resolves with the four fields the worker found', async () => {
    answer = { ok: true, value: METADATA };
    await expect(readMetadataInWorker(new Uint8Array([1]))).resolves.toEqual(METADATA);
  });

  it('refuses an answer that is not four strings', async () => {
    answer = { ok: true, value: { ...METADATA, title: 4 } };
    const thrown = await readMetadataInWorker(new Uint8Array([1])).catch((e: unknown) => e);
    expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe('Internal');
  });
});

describe('what counts as metadata', () => {
  it('is exactly the four fields, each a string', () => {
    expect(isMetadata(METADATA)).toBe(true);
    expect(isMetadata(EMPTY_METADATA)).toBe(true);
    expect(isMetadata({ title: '', author: '', subject: '' })).toBe(false);
    expect(isMetadata({ ...METADATA, extra: '' })).toBe(false);
    expect(isMetadata(null)).toBe(false);
  });
});

describe('the empty value', () => {
  it('says the same thing as the tools package\u2019s own', async () => {
    // A deliberate duplicate: importing the constant would be a value import of the tools package
    // and would put pdf-lib in the page's chunk (FR-501). This is what keeps the two in step.
    const { NO_METADATA, METADATA_FIELDS } = await import('@misterpdf/tools-client');
    expect(EMPTY_METADATA).toEqual(NO_METADATA);
    expect(Object.keys(EMPTY_METADATA)).toEqual([...METADATA_FIELDS]);
  });
});
