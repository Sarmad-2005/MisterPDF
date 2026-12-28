/**
 * The shared read bridge — PR-12, REL-03, INV-6.
 *
 * What is testable without a browser is the protocol and the failure handling, which is where the
 * bugs are: a worker that answers with rubbish, a worker that never comes up, a read cancelled
 * because the user chose another file. Each read's own parsing is tested in
 * `packages/tools-client`, against real documents.
 *
 * The worker is a stand-in handed to the bridge as its spawn function, because jsdom has no
 * `Worker` and because what is asserted is what the bridge does with the answer. The stand-in
 * records what it was posted, so the transfer list is assertable too — dropping it is the easy
 * way to turn a 50MB read into a 50MB copy (PR-12).
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ToolErrorException } from '@misterpdf/core';

import { readInWorker, type ReadReply, type ValueCheck } from './bridge.js';

/** What the fake worker was asked to do. */
interface Posted {
  readonly data: unknown;
  readonly transfer: readonly unknown[] | undefined;
}

const posted: Posted[] = [];
let spawned = 0;
let terminated = 0;
/** What the next worker answers with, `'error'` to fire `onerror`, or nothing to stay silent. */
let answer: unknown;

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

function spawn(): Worker {
  spawned += 1;
  return new FakeWorker() as unknown as Worker;
}

/** A read whose answer is a number, so a string is an answer it does not recognise. */
const isNumber: ValueCheck<number> = (value): value is number => typeof value === 'number';

async function kindOf(pending: Promise<unknown>): Promise<string | undefined> {
  const thrown = await pending.catch((e: unknown) => e);
  return thrown instanceof ToolErrorException ? thrown.error.kind : undefined;
}

beforeEach(() => {
  posted.length = 0;
  spawned = 0;
  terminated = 0;
  answer = undefined;
});

describe('reading in a worker', () => {
  it('resolves with what the worker found', async () => {
    answer = { ok: true, value: 7 } satisfies ReadReply<number>;
    await expect(readInWorker(spawn, new Uint8Array([1, 2, 3]), isNumber)).resolves.toBe(7);
  });

  it('transfers the bytes rather than copying them', async () => {
    // The whole main-thread cost of a read. Dropping the transfer list is how a 50MB read becomes
    // a 50MB structured clone on a phone (PR-12).
    answer = { ok: true, value: 7 };
    await readInWorker(spawn, new Uint8Array([1, 2, 3]), isNumber);

    const first = posted[0];
    expect(first?.transfer).toHaveLength(1);
    expect(first?.transfer?.[0]).toBeInstanceOf(ArrayBuffer);
  });

  it('does not detach the caller\u2019s own bytes', async () => {
    // The caller keeps the file and reads it again for the run itself. Transferring the array it
    // was given would leave it with a zero-length view and no explanation.
    answer = { ok: true, value: 7 };
    const bytes = new Uint8Array([1, 2, 3]);
    await readInWorker(spawn, bytes, isNumber);
    expect(bytes.byteLength).toBe(3);
  });

  it('rejects with the kind the worker reported', async () => {
    answer = { ok: false, error: { kind: 'CorruptDocument', detail: { stage: 'header' } } };
    expect(await kindOf(readInWorker(spawn, new Uint8Array([1]), isNumber))).toBe(
      'CorruptDocument',
    );
  });

  it('carries an unsupported-feature refusal through intact', async () => {
    // FR-119's XFA refusal crosses this boundary. The feature is what makes the message honest,
    // so losing it in transit would put the contradictory sentence back on screen.
    const error = {
      kind: 'UnsupportedFormat',
      detail: { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' },
    };
    answer = { ok: false, error };
    const thrown = await readInWorker(spawn, new Uint8Array([1]), isNumber).catch((e: unknown) => e);
    expect(thrown instanceof ToolErrorException ? thrown.error : undefined).toEqual(error);
  });

  it('rejects with a kind when the worker never comes up', async () => {
    // REL-03: no user meets an unrendered failure, including when the failure is ours.
    answer = 'error';
    expect(await kindOf(readInWorker(spawn, new Uint8Array([1]), isNumber))).toBe('Internal');
  });

  it('rejects with a kind when the worker answers with something unrecognisable', async () => {
    answer = { nonsense: true };
    expect(await kindOf(readInWorker(spawn, new Uint8Array([1]), isNumber))).toBe('Internal');
  });

  it('rejects a value the read does not recognise rather than handing it on', async () => {
    answer = { ok: true, value: 'not a number' };
    expect(await kindOf(readInWorker(spawn, new Uint8Array([1]), isNumber))).toBe('Internal');
  });

  it('rejects a refusal that carries no kind from the taxonomy', async () => {
    answer = { ok: false, error: { kind: 'SomethingWeInvented', detail: {} } };
    expect(await kindOf(readInWorker(spawn, new Uint8Array([1]), isNumber))).toBe('Internal');
  });

  it('terminates the worker whatever happened', async () => {
    answer = { ok: true, value: 7 };
    await readInWorker(spawn, new Uint8Array([1]), isNumber);
    expect(terminated).toBe(1);

    answer = 'error';
    await readInWorker(spawn, new Uint8Array([1]), isNumber).catch(() => undefined);
    expect(terminated).toBe(2);
  });

  it('refuses to start once the read has been cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      readInWorker(spawn, new Uint8Array([1]), isNumber, controller.signal),
    ).rejects.toThrow();
    // And did not start a worker to find that out.
    expect(spawned).toBe(0);
  });

  it('rejects when cancelled mid-read, and lets go of the worker', async () => {
    // The case the islands rely on: choosing a second file while the first is still being parsed
    // must not leave a worker running or deliver the first document's answer.
    const controller = new AbortController();
    const pending = readInWorker(spawn, new Uint8Array([1]), isNumber, controller.signal);
    controller.abort();

    await expect(pending).rejects.toThrow();
    expect(terminated).toBe(1);
  });
});
