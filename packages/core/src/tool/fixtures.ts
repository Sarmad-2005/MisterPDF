/**
 * A worker that is not a worker, for testing the bridge.
 *
 * The point of declaring the protocol's two ports structurally (see `protocol.ts`) is
 * that something other than a browser can satisfy them. This file is that something: a
 * linked pair of ports where the host's `postMessage` arrives at the worker's listener
 * and vice versa, so a test exercises the real host code against the real worker code
 * with nothing stubbed between them.
 *
 * Delivery is asynchronous, through `queueMicrotask`, because a real `postMessage` is.
 * Synchronous delivery would hide every ordering bug the bridge could have — a reply
 * handled before the handler that sends it has returned, a settle racing a timer — and
 * those are the bugs that only appear on a slow device.
 *
 * Not exported from the package. It is test apparatus, and a fake worker reachable from
 * `@misterpdf/core` is a fake worker that eventually ships in something.
 */

import { createError, ToolErrorException } from '../errors/create.js';
import { asFileContent, asFileName } from '../errors/forbidden.js';
import { defineTool } from './contract.js';
import type {
  InputDocument,
  OutputDocument,
  ToolContext,
  ToolInput,
  ToolModule,
  ToolOutput,
} from './contract.js';
import type { ToolRunDeadlines } from './bridge.js';
import type {
  WorkerHostPort,
  WorkerMessageEvent,
  WorkerSelfPort,
  WorkerTransferOptions,
} from './protocol.js';

type MessageListener = (event: WorkerMessageEvent) => void;
type PlainListener = (event: unknown) => void;

/** A record of one `postMessage`, so tests can assert what crossed the boundary. */
export interface PostedMessage {
  readonly message: unknown;
  readonly transfer: readonly ArrayBufferLike[] | undefined;
}

export interface FakeWorkerPair {
  readonly host: WorkerHostPort;
  readonly worker: WorkerSelfPort;
  /** Everything the host posted, in order, with its transfer list (PR-12). */
  readonly postedByHost: readonly PostedMessage[];
  /** Everything the worker posted, in order, with its transfer list. */
  readonly postedByWorker: readonly PostedMessage[];
  /** Has the host terminated the worker? */
  readonly isTerminated: () => boolean;
  /** Fire the worker's `error` event: a script that threw where nothing caught it. */
  readonly crash: () => void;
  /** Fire `messageerror`: a message that would not deserialise. */
  readonly corruptMessage: () => void;
  /**
   * Stop delivering anything, in either direction, without any event.
   *
   * This is a worker the browser killed — for memory, usually. There is no notification
   * for it, which is the whole reason the bridge has deadlines rather than detections,
   * and a test that cannot reproduce silence cannot prove the deadlines work.
   */
  readonly goSilent: () => void;
}

export function createFakeWorkerPair(): FakeWorkerPair {
  const hostMessageListeners: MessageListener[] = [];
  const hostErrorListeners: PlainListener[] = [];
  const hostMessageErrorListeners: PlainListener[] = [];
  const workerMessageListeners: MessageListener[] = [];

  const postedByHost: PostedMessage[] = [];
  const postedByWorker: PostedMessage[] = [];

  let terminated = false;
  let silent = false;

  const deliver = (listeners: readonly MessageListener[], message: unknown): void => {
    queueMicrotask(() => {
      if (terminated || silent) return;
      for (const listener of [...listeners]) listener({ data: message });
    });
  };

  const host: WorkerHostPort = {
    postMessage(message: unknown, options?: WorkerTransferOptions): void {
      postedByHost.push({ message, transfer: options?.transfer });
      deliver(workerMessageListeners, message);
    },
    addEventListener(
      type: 'message' | 'error' | 'messageerror',
      listener: MessageListener | PlainListener,
    ): void {
      if (type === 'message') hostMessageListeners.push(listener as MessageListener);
      else if (type === 'error') hostErrorListeners.push(listener as PlainListener);
      else hostMessageErrorListeners.push(listener as PlainListener);
    },
    terminate(): void {
      terminated = true;
    },
  };

  const worker: WorkerSelfPort = {
    postMessage(message: unknown, options?: WorkerTransferOptions): void {
      postedByWorker.push({ message, transfer: options?.transfer });
      deliver(hostMessageListeners, message);
    },
    addEventListener(_type: 'message', listener: MessageListener): void {
      workerMessageListeners.push(listener);
    },
    removeEventListener(_type: 'message', listener: MessageListener): void {
      const at = workerMessageListeners.indexOf(listener);
      if (at >= 0) workerMessageListeners.splice(at, 1);
    },
  };

  const fireAll = (listeners: readonly PlainListener[]): void => {
    queueMicrotask(() => {
      if (terminated) return;
      for (const listener of [...listeners]) listener({});
    });
  };

  return {
    host,
    worker,
    postedByHost,
    postedByWorker,
    isTerminated: () => terminated,
    crash: () => {
      fireAll(hostErrorListeners);
    },
    corruptMessage: () => {
      fireAll(hostMessageErrorListeners);
    },
    goSilent: () => {
      silent = true;
    },
  };
}

/** A document to feed a tool, with bytes nobody has to read. */
export function fakeInputDocument(
  name = 'document.pdf',
  bytes: readonly number[] = [0x25, 0x50, 0x44, 0x46],
): InputDocument {
  return {
    name: asFileName(name),
    bytes: asFileContent(Uint8Array.from(bytes)),
    format: 'pdf',
  };
}

export function fakeToolInput(documents: readonly InputDocument[] = [fakeInputDocument()]): ToolInput {
  return { documents };
}

export function fakeOutputDocument(name = 'document-out.pdf'): OutputDocument {
  return {
    suggestedName: asFileName(name),
    bytes: asFileContent(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d])),
    format: 'pdf',
  };
}

export function fakeToolOutput(documents: readonly OutputDocument[] = [fakeOutputDocument()]): ToolOutput {
  return { documents };
}

/**
 * Deadlines far longer than any test needs, for the tests that are about behaviour.
 *
 * A behaviour test must never be racing a deadline: if it is, a loaded CI machine turns
 * "the bridge reports progress" into a flake, and a flaky test about cancellation is
 * worse than no test at all because it trains people to re-run the suite.
 */
export const PATIENT_DEADLINES: ToolRunDeadlines = {
  startupMs: 30_000,
  runMs: 30_000,
  abortGraceMs: 30_000,
};

/**
 * Deadlines short enough to wait for, for the tests that are about deadlines.
 *
 * Safe in the other direction: these tests assert that a deadline *did* fire, and a slow
 * machine makes that more certain rather than less.
 */
export const IMPATIENT_DEADLINES: ToolRunDeadlines = {
  startupMs: 20,
  runMs: 20,
  abortGraceMs: 10,
};

/** How a fake tool should behave. Plain data, because options have to be (INV-1). */
export interface FakeToolOptions {
  /** Units of work, each reporting progress and yielding to the event loop. */
  readonly steps: number;
  /** What to do instead of finishing. */
  readonly failWith?: FakeToolFailure;
  /** Keep working after cancellation, as a tool that forgot its signal would. */
  readonly ignoreAbort?: boolean;
  /** Never settle, as a tool stuck in a loop would. */
  readonly hang?: boolean;
  /**
   * Report progress after returning, as a tool that scheduled a callback and forgot it
   * would. Without this the guard in `serveToolModule` would be untested: a tool that only
   * reports before returning cannot produce a report after settlement, so the test would
   * pass whether the guard were there or not.
   */
  readonly lateProgress?: boolean;
}

/**
 * The four ways a fake tool can end badly.
 *
 *   - `taxonomy`     what a well-behaved tool does: a kind from the taxonomy.
 *   - `out-of-memory` a failed allocation, which is what HW-02 and REL-03 are about.
 *   - `untyped`       a bare string, standing in for a WASM module or a dependency that
 *                     throws something nobody classified. The bridge has to close the
 *                     taxonomy over this case; a lint rule cannot reach inside a
 *                     dependency.
 *   - `synchronous`   a throw before the first `await`, from a `run` that is not really
 *                     async. Caught by the same path, which is why the call sits inside
 *                     the `try` rather than beside it.
 */
export type FakeToolFailure = 'taxonomy' | 'out-of-memory' | 'untyped' | 'synchronous';

/** Yield to the event loop, so a run is genuinely interruptible between steps. */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A tool that does no work and every interesting thing that can happen while doing it.
 *
 * It exercises the bridge from the inside: real `defineTool`, real `ctx`, real throws. A
 * stub that only resolved would test the happy path and nothing else, and the happy path
 * is the half that was always going to work.
 */
export function createFakeTool(): ToolModule<FakeToolOptions> {
  return defineTool<FakeToolOptions>({
    id: 'fake-tool',
    run: async (input: ToolInput, options: FakeToolOptions, ctx: ToolContext): Promise<ToolOutput> => {
      if (options.failWith === 'synchronous') {
        throw new ToolErrorException(createError('CorruptDocument', { stage: 'header' }));
      }

      for (let step = 0; step < options.steps; step += 1) {
        // What a tool does about cancellation: check between units of work and stop. The
        // standard `AbortSignal` method is the whole convention — the worker side sees the
        // signal is set and reports the run as stopped, whatever was thrown on the way out.
        if (options.ignoreAbort !== true) ctx.signal.throwIfAborted();

        ctx.onProgress({
          determinacy: 'determinate',
          stage: 'process',
          completed: step + 1,
          total: options.steps,
        });
        await tick();
      }

      switch (options.failWith) {
        case 'taxonomy':
          throw new ToolErrorException(createError('PasswordRequired', {}));
        case 'out-of-memory':
          throw new RangeError();
        case 'untyped':
          // Not an `Error` at all. That is the point of the fixture: a WASM module or a
          // dependency can throw anything, and the bridge still has to resolve it to a kind.
          throw 'something nobody classified';
        case undefined:
          // 'synchronous' already returned above, which is why it is absent here: the
          // early throw narrows it out of the union.
          break;
      }

      if (options.lateProgress === true) {
        setTimeout(() => {
          ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
        }, 1);
      }

      if (options.hang === true) {
        await new Promise<never>(() => {
          /* never settles */
        });
      }

      return fakeToolOutput([fakeOutputDocument(), ...input.documents.slice(1).map(() => fakeOutputDocument())]);
    },
  });
}
