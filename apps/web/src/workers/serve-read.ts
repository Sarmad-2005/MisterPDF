/**
 * The worker half of every read — PR-12, INV-6, REL-03.
 *
 * `../reads/bridge.ts` explains what a read is and why it is not a tool. This is what a read
 * worker's entry point calls: it receives bytes, runs the one function it was given, and answers
 * with the value or a kind from the taxonomy. Two messages, one in each direction.
 *
 * It silences third-party console output before anything is parsed, for the reason
 * `silence.ts` measured: pdf-lib writes object numbers and byte offsets out of the user's
 * document to the console, and INV-6 does not distinguish between a log we wrote and a log a
 * dependency wrote.
 */

import { createError, isToolError, ToolErrorException, type ToolError } from '@misterpdf/core';

import type { ReadReply, ReadRequest } from '../reads/bridge.js';
import { silenceThirdPartyLogging } from './silence.js';

/** What a worker scope offers, narrowed to what a read uses, so it can be stood in for. */
export interface ReadPort {
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: ReadReply<unknown>): void;
}

/** Whether a message is one of ours. */
function isRequest(data: unknown): data is ReadRequest {
  return (
    typeof data === 'object' &&
    data !== null &&
    'bytes' in data &&
    (data as { readonly bytes: unknown }).bytes instanceof ArrayBuffer
  );
}

/**
 * Close the taxonomy, as `serveToolModule` does at the tool boundary.
 *
 * Four lines rather than a shared helper, because the one in `packages/core/src/tool/worker.ts`
 * is private to that module, and exporting it would widen the contract package for the sake of
 * something that is not a tool. The reasoning is entirely that function's: a `RangeError` is
 * what a browser raises when an allocation fails, which HW-02 says users will meet on the device
 * the budgets are measured on, and REL-03 asks for an explanatory message rather than a blank
 * page. The stage is `load`, because reading is loading and nothing else.
 */
export function classify(thrown: unknown): ToolError {
  if (thrown instanceof ToolErrorException) return thrown.error;
  if (isToolError(thrown)) return thrown;
  if (thrown instanceof RangeError) return createError('OutOfMemory', { stage: 'load' });
  return createError('Internal', {});
}

/**
 * Serve one read on `port` — the worker's own scope, unless a test stands in for it.
 *
 * Every request is answered exactly once. A message nobody here sent is answered with `Internal`
 * rather than ignored, because the other side is waiting for an answer and silence would leave
 * a person looking at a spinner.
 */
export function serveRead<T>(
  read: (bytes: Uint8Array) => Promise<T>,
  port: ReadPort = self as unknown as ReadPort,
): void {
  silenceThirdPartyLogging();

  port.addEventListener('message', (event: MessageEvent<unknown>): void => {
    if (!isRequest(event.data)) {
      port.postMessage({ ok: false, error: createError('Internal', {}) });
      return;
    }

    void read(new Uint8Array(event.data.bytes)).then(
      (value) => {
        port.postMessage({ ok: true, value });
      },
      (thrown: unknown) => {
        port.postMessage({ ok: false, error: classify(thrown) });
      },
    );
  });
}
