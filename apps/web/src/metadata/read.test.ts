/**
 * The main-thread half of FR-121's read.
 *
 * What is testable here without a browser is the protocol and the failure handling, which is
 * where the bugs are: a worker that answers with rubbish, a worker that never comes up, a read
 * cancelled because the user chose another file. The parsing itself is tested in
 * `packages/tools-client/src/edit-metadata`, against real documents.
 *
 * `Worker` is replaced for the duration, because jsdom has none and because the point of these
 * assertions is what this module does with the answer rather than what the worker computes. The
 * stand-in records what it was posted, so the transfer list is assertable too — dropping it is
 * the easy way to turn a 50MB read into a 50MB copy (PR-12).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolErrorException } from '@misterpdf/core';
import type { DocumentMetadata } from '@misterpdf/tools-client';

import { EMPTY_METADATA, readMetadataInWorker, type MetadataReply } from './read.js';

/** What the fake worker was asked to do. */
interface Posted {
  readonly data: unknown;
  readonly transfer: readonly unknown[] | undefined;
}

const posted: Posted[] = [];
let terminated = 0;
/** What the next worker answers with, or `'error'` to fire `onerror`, or nothing to stay silent. */
let answer: MetadataReply | 'error' | undefined;

class FakeWorker {
  public onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  public onerror: ((event: unknown) => void) | null = null;

  public postMessage(data: unknown, transfer?: readonly unknown[]): void {
    posted.push({ data, transfer });
    const reply = answer;
    if (reply === undefined) return;
    // A microtask, as a real worker's reply is: the promise must already be waiting.
    queueMicrotask(() => {
      if (reply === 'error') this.onerror?.({});
      else this.onmessage?.({ data: reply } as MessageEvent<unknown>);
    });
  }

  public terminate(): void {
    terminated += 1;
  }
}

const METADATA: DocumentMetadata = Object.freeze({
  title: 'a title',
  author: 'a person',
  subject: 'a subject',
  keywords: 'one, two',
});

beforeEach(() => {
  posted.length = 0;
  terminated = 0;
  answer = undefined;
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reading in a worker', () => {
  it('resolves with what the worker found', async () => {
    answer = { ok: true, metadata: METADATA };
    await expect(readMetadataInWorker(new Uint8Array([1, 2, 3]))).resolves.toEqual(METADATA);
  });

  it('transfers the bytes rather than copying them', async () => {
    // The whole main-thread cost of this module. Dropping the transfer list is how a 50MB read
    // becomes a 50MB structured clone on a phone (PR-12).
    answer = { ok: true, metadata: METADATA };
    await readMetadataInWorker(new Uint8Array([1, 2, 3]));

    const first = posted[0];
    expect(first?.transfer).toHaveLength(1);
    expect(first?.transfer?.[0]).toBeInstanceOf(ArrayBuffer);
  });

  it('does not detach the caller\u2019s own bytes', async () => {
    // The caller keeps the file and may read it again for the run itself. Transferring the array
    // it was given would leave it with a zero-length view and no explanation.
    answer = { ok: true, metadata: METADATA };
    const bytes = new Uint8Array([1, 2, 3]);
    await readMetadataInWorker(bytes);
    expect(bytes.byteLength).toBe(3);
  });

  it('rejects with the kind the worker reported', async () => {
    answer = { ok: false, error: { kind: 'CorruptDocument', detail: { stage: 'header' } } };
    const thrown = await readMetadataInWorker(new Uint8Array([1])).catch((e: unknown) => e);

    expect(thrown).toBeInstanceOf(ToolErrorException);
    expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe(
      'CorruptDocument',
    );
  });

  it('rejects with a kind when the worker never comes up', async () => {
    // REL-03: no user meets an unrendered failure, including when the failure is ours.
    answer = 'error';
    const thrown = await readMetadataInWorker(new Uint8Array([1])).catch((e: unknown) => e);
    expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe('Internal');
  });

  it('rejects with a kind when the worker answers with something unrecognisable', async () => {
    answer = { nonsense: true } as unknown as MetadataReply;
    const thrown = await readMetadataInWorker(new Uint8Array([1])).catch((e: unknown) => e);
    expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe('Internal');
  });

  it('terminates the worker whatever happened', async () => {
    answer = { ok: true, metadata: METADATA };
    await readMetadataInWorker(new Uint8Array([1]));
    expect(terminated).toBe(1);

    answer = 'error';
    await readMetadataInWorker(new Uint8Array([1])).catch(() => undefined);
    expect(terminated).toBe(2);
  });

  it('refuses to start once the read has been cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(readMetadataInWorker(new Uint8Array([1]), controller.signal)).rejects.toThrow();
    // And did not start a worker to find that out.
    expect(posted).toHaveLength(0);
  });

  it('rejects when cancelled mid-read, and lets go of the worker', async () => {
    // The case the island relies on: choosing a second file while the first is still being parsed
    // must not leave a worker running or deliver the first document's answer into the fields.
    const controller = new AbortController();
    answer = undefined;

    const pending = readMetadataInWorker(new Uint8Array([1]), controller.signal);
    controller.abort();

    await expect(pending).rejects.toThrow();
    expect(terminated).toBe(1);
  });
});

describe('the empty value', () => {
  it('says the same thing as the tools package\u2019s own', async () => {
    // A deliberate duplicate: importing the constant would be a value import of the tools package
    // and would put pdf-lib in the page's chunk (FR-501). This is what keeps the two in step.
    const { NO_METADATA } = await import('@misterpdf/tools-client');
    expect(EMPTY_METADATA).toEqual(NO_METADATA);
  });
});
