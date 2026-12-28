/**
 * Asking a worker what a document contains — PR-12, FR-501, INV-6.
 *
 * The main-thread half of every *read*: an answer about a document that the island needs before
 * a tool can run, and that a tool cannot give because a tool returns documents. FR-121 needs the
 * title and author so it can show the fields filled in; FR-119 needs the form's fields so it can
 * render an input for each one. Both are the same shape — bytes in, one plain value out — and
 * this is the one place that shape is implemented.
 *
 * ## Why a read is not a tool
 *
 * `ToolModule` is `(buffers, options) => buffers` (INV-1), and widening it with a second method
 * would hand every tool a channel for returning something that is not a document. A read is a
 * plain function over bytes in `packages/tools-client`, and a worker entry in `../workers` serves
 * it through `serveRead`. Neither side knows which read it is carrying.
 *
 * ## Why this was extracted rather than copied
 *
 * FR-121 introduced the first read with a two-message protocol of its own. FR-119 was the second,
 * and a second hand-written protocol is the point at which they start to drift: one terminates its
 * worker on cancellation and one forgets, one transfers a copy and one detaches the caller's file.
 * So the protocol, the transfer, the teardown and the failure handling live here once, and each
 * read supplies only the two things that differ: which worker to start, and what a valid answer
 * looks like.
 *
 * ## Why the worker is passed in as a function
 *
 * The bundler finds a worker entry by seeing `new Worker(new URL('<literal>', import.meta.url))`
 * written out at the call site. A path passed in as a string is a path it cannot see, and the
 * worker would not be emitted. So each read module writes its own `new Worker(...)` inside a
 * function, and this module calls it.
 *
 * ## Why a worker per read, torn down after it
 *
 * A read happens when a file is chosen, once or twice in a session. A worker held open between
 * reads is a parked copy of the document's object graph on a device that may not have room for
 * it (HW-02). Starting one costs a few milliseconds off the main thread.
 *
 * ## INV-6
 *
 * A copy of the bytes is transferred to the worker and the worker answers with a plain value.
 * Nothing is fetched, nothing is stored, and the failure path carries a kind from the taxonomy
 * rather than a message — so a damaged document cannot put a byte offset, let alone a file name,
 * anywhere.
 */

import { createError, isToolError, ToolErrorException, type ToolError } from '@misterpdf/core';

/** What a read worker answers with. One shape, so the listener has one branch. */
export type ReadReply<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ToolError };

/** What arrives at a read worker. */
export interface ReadRequest {
  readonly bytes: ArrayBuffer;
}

/** Starts the worker for one read. Written at the call site so the bundler can see the URL. */
export type SpawnReader = () => Worker;

/** Whether a worker's answer is a value this read recognises. */
export type ValueCheck<T> = (value: unknown) => value is T;

/** An `Internal` failure, thrown. Ours rather than the document's, whenever it is used. */
function internal(): ToolErrorException {
  return new ToolErrorException(createError('Internal', {}));
}

/**
 * Settle a reply: the value, or the exception to reject with.
 *
 * Separate from the listener so the three outcomes — a value this read recognises, a refusal
 * carrying a kind, and anything else — are one decision rather than three branches inside an
 * event handler.
 */
function settle<T>(data: unknown, isValue: ValueCheck<T>): { value: T } | { thrown: Error } {
  if (typeof data !== 'object' || data === null || !('ok' in data)) return { thrown: internal() };
  const reply = data as { readonly ok: unknown; readonly value?: unknown; readonly error?: unknown };
  if (reply.ok === true && isValue(reply.value)) return { value: reply.value };
  if (reply.ok === false && isToolError(reply.error)) {
    return { thrown: new ToolErrorException(reply.error) };
  }
  // A message in a shape nobody here sent, or a value the read does not recognise.
  return { thrown: internal() };
}

/**
 * Run one read in a fresh worker and resolve with its answer.
 *
 * Rejects with a `ToolErrorException` carrying a kind from the taxonomy: the document's own
 * refusal where it is damaged, encrypted or unsupported, and `Internal` where the worker never
 * came up or answered with something unrecognisable. Rejects with the signal's reason when the
 * read is cancelled — the island's case, when a second file is chosen while the first is still
 * being parsed — and in every case terminates the worker before settling.
 */
export async function readInWorker<T>(
  spawn: SpawnReader,
  bytes: Uint8Array,
  isValue: ValueCheck<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();

  const worker = spawn();

  try {
    return await new Promise<T>((resolve, reject) => {
      const stop = (): void => {
        worker.onmessage = null;
        worker.onerror = null;
      };

      worker.onmessage = (event: MessageEvent<unknown>): void => {
        stop();
        const outcome = settle(event.data, isValue);
        if ('value' in outcome) resolve(outcome.value);
        else reject(outcome.thrown);
      };

      // A worker that failed to start, or threw before its own handler could answer. The tool
      // bridge closes the taxonomy the same way: no user meets an unrendered failure (REL-03).
      worker.onerror = (): void => {
        stop();
        reject(internal());
      };

      signal?.addEventListener(
        'abort',
        () => {
          stop();
          reject(signal.reason as Error);
        },
        { once: true },
      );

      // Transferred rather than cloned, as in the tool bridge: handing over 50MB should cost what
      // handing over 50 bytes costs (PR-12). A copy is what is transferred, because the caller
      // keeps the file and will read it again for the run itself.
      const copy = bytes.slice();
      const request: ReadRequest = { bytes: copy.buffer };
      worker.postMessage(request, [copy.buffer]);
    });
  } finally {
    // Whatever happened. A worker left running after a rejected read is a parked document.
    worker.terminate();
  }
}
