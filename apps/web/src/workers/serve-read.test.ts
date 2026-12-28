/**
 * The worker half of the shared read bridge — REL-03, INV-6.
 *
 * Driven through a stand-in port rather than a real worker scope, because the assertions are
 * about what goes back across the boundary: exactly one answer per request, and never anything
 * but a value or a kind from the taxonomy.
 */

import { describe, expect, it } from 'vitest';
import { createError, ToolErrorException } from '@misterpdf/core';

import type { ReadReply } from '../reads/bridge.js';
import { classify, serveRead, type ReadPort } from './serve-read.js';

/** A port that records answers and lets the test deliver one message. */
function port(): {
  readonly port: ReadPort;
  readonly answers: ReadReply<unknown>[];
  deliver(data: unknown): void;
} {
  const answers: ReadReply<unknown>[] = [];
  let listener: ((event: MessageEvent<unknown>) => void) | undefined;
  return {
    port: {
      addEventListener: (_type, handler) => {
        listener = handler;
      },
      postMessage: (message) => {
        answers.push(message);
      },
    },
    answers,
    deliver: (data) => {
      listener?.({ data } as MessageEvent<unknown>);
    },
  };
}

/** Let the read's promise settle. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('serving a read', () => {
  it('hands the read the bytes it was sent, and answers with the value', async () => {
    const seen: number[] = [];
    const harness = port();
    serveRead(async (bytes) => {
      seen.push(bytes.byteLength);
      return 'found';
    }, harness.port);

    harness.deliver({ bytes: new Uint8Array([1, 2, 3]).buffer });
    await settled();

    expect(seen).toEqual([3]);
    expect(harness.answers).toEqual([{ ok: true, value: 'found' }]);
  });

  it('answers a refusal with its kind, intact', async () => {
    const refusal = createError('UnsupportedFormat', {
      detected: 'pdf',
      accepted: ['pdf'],
      feature: 'xfa-form',
    });
    const harness = port();
    serveRead(() => Promise.reject(new ToolErrorException(refusal)), harness.port);

    harness.deliver({ bytes: new ArrayBuffer(1) });
    await settled();

    expect(harness.answers).toEqual([{ ok: false, error: refusal }]);
  });

  it('answers a message nobody here sent rather than leaving the page waiting', () => {
    const harness = port();
    serveRead(() => Promise.resolve('never'), harness.port);

    harness.deliver({ notBytes: true });

    expect(harness.answers).toHaveLength(1);
    expect(harness.answers[0]).toMatchObject({ ok: false, error: { kind: 'Internal' } });
  });
});

describe('closing the taxonomy', () => {
  it('keeps a kind that was thrown or returned', () => {
    const error = createError('PasswordRequired', {});
    expect(classify(new ToolErrorException(error))).toBe(error);
    expect(classify(error)).toBe(error);
  });

  it('turns a failed allocation into the explanatory kind (REL-03)', () => {
    expect(classify(new RangeError('Array buffer allocation failed'))).toEqual(
      createError('OutOfMemory', { stage: 'load' }),
    );
  });

  it('turns anything else into Internal, and carries none of what was thrown', () => {
    // INV-6: a parser's own message can quote the document. Nothing of it may cross.
    const error = classify(new TypeError('object 12 0 at offset 4096'));
    expect(error).toEqual(createError('Internal', {}));
    expect(JSON.stringify(error)).not.toContain('4096');
  });
});
