/**
 * The protocol between the main thread and the worker a tool runs in — DC-06, PR-12.
 *
 * PR-12 requires that client-side processing never block the main thread for more than
 * 50ms, and SRS §4.4 is explicit that this means a Web Worker: a WASM operation on the
 * main thread freezes the interface and, on mobile, trips the browser's unresponsive-page
 * prompt. So every tool runs behind this protocol, and the main thread's entire share of
 * the work is posting one message and handling a few small ones.
 *
 * `packages/core` names no DOM type. It compiles with `lib: ES2022` so that the same
 * contract and the same bridge serve the browser tier, the server tier (FR-601) and the
 * tests, and `Worker` lives in the DOM library. The two interfaces below are therefore
 * declared structurally, describing only the four operations the bridge actually
 * performs. A real `Worker` satisfies `WorkerHostPort` and a real `DedicatedWorkerGlobalScope`
 * satisfies `WorkerSelfPort`, without either being named here, and a fake satisfies both
 * — which is what lets the bridge be tested without a browser.
 */

import type { ToolError } from '../errors/create.js';
import type { ToolInput, ToolOutput, ToolProgress } from './contract.js';

/** Correlates a response with the run that caused it. */
export type ToolRunId = string;

/**
 * Buffers to move rather than copy.
 *
 * This is the load-bearing part of PR-12. Structured-cloning a 50MB document across the
 * worker boundary copies 50MB on the main thread; transferring it moves the buffer and
 * costs nothing, whatever the size. HW-02 allows 512MB of heap for a 50MB file, which a
 * copy on each boundary crossing spends twice over for no reason.
 */
export interface WorkerTransferOptions {
  readonly transfer?: readonly ArrayBufferLike[];
}

/** Main thread to worker. */
export type HostMessage<TOptions> =
  | {
      readonly type: 'run';
      readonly runId: ToolRunId;
      readonly input: ToolInput;
      readonly options: TOptions;
    }
  | { readonly type: 'abort'; readonly runId: ToolRunId };

/**
 * Worker to main thread.
 *
 * `ready` is sent once, when the worker has installed its listener. It is what separates
 * "the worker script failed to load" from "the tool is taking a long time": without it,
 * a worker that never came up is indistinguishable from a slow one and would be reported
 * as a timeout, which tells the user to try a smaller file about a problem that is ours.
 */
export type WorkerMessage =
  | { readonly type: 'ready' }
  | {
      readonly type: 'progress';
      readonly runId: ToolRunId;
      readonly progress: ToolProgress;
    }
  | { readonly type: 'completed'; readonly runId: ToolRunId; readonly output: ToolOutput }
  | { readonly type: 'failed'; readonly runId: ToolRunId; readonly error: ToolError }
  | { readonly type: 'aborted'; readonly runId: ToolRunId };

/** A message event, reduced to the one property the bridge reads. */
export interface WorkerMessageEvent {
  readonly data: unknown;
}

/**
 * The worker, as the main thread holds it.
 *
 * `error` fires when the worker's script throws where nothing can catch it — a failed
 * import, a top-level throw, an uncaught rejection in the worker's own plumbing.
 * `messageerror` fires when a message arrives that cannot be deserialised. Both are
 * treated as a crash; neither carries anything the bridge reads, because an `ErrorEvent`
 * carries a free-form message and a filename, and those are exactly the fields INV-6 and
 * SEC-11 keep out of error payloads.
 */
export interface WorkerHostPort {
  postMessage(message: unknown, options?: WorkerTransferOptions): void;
  addEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
  addEventListener(type: 'error' | 'messageerror', listener: (event: unknown) => void): void;
  terminate(): void;
}

/** The worker's own global scope, as the worker side holds it. */
export interface WorkerSelfPort {
  postMessage(message: unknown, options?: WorkerTransferOptions): void;
  addEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: WorkerMessageEvent) => void): void;
}

/**
 * The distinct `ArrayBuffer`s behind a set of documents.
 *
 * Deduplicated, because `postMessage` throws if the same buffer appears twice in a
 * transfer list, and two documents can easily be views onto one buffer — a `File` read in
 * one pass and split, for instance.
 *
 * Note what transferring a view's `buffer` means: the whole underlying buffer moves, not
 * just the view's slice. For the bridge's purposes that is what is wanted, since the main
 * thread is handing the document over wholesale, and it is a second reason the main
 * thread should not hold other data in a buffer it is about to send.
 *
 * Cost is proportional to the number of documents, never to their size, which is what
 * keeps this safe to call on the main thread under PR-12.
 */
export function transferableBuffers(
  documents: readonly { readonly bytes: Uint8Array }[],
): readonly ArrayBufferLike[] {
  const buffers = new Set<ArrayBufferLike>();
  for (const document of documents) {
    buffers.add(document.bytes.buffer);
  }
  return [...buffers];
}

/** Is this a message from the worker? Narrowing for an untyped `event.data`. */
export function isWorkerMessage(value: unknown): value is WorkerMessage {
  if (typeof value !== 'object' || value === null) return false;
  const { type } = value as { readonly type?: unknown };
  return (
    type === 'ready' ||
    type === 'progress' ||
    type === 'completed' ||
    type === 'failed' ||
    type === 'aborted'
  );
}

/** Is this a message from the host? Narrowing for an untyped `event.data`. */
export function isHostMessage<TOptions>(value: unknown): value is HostMessage<TOptions> {
  if (typeof value !== 'object' || value === null) return false;
  const { type } = value as { readonly type?: unknown };
  return type === 'run' || type === 'abort';
}
