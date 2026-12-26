/**
 * The main-thread side of the bridge — PR-12, DC-06, REL-03.
 *
 * Runs one tool in one worker and resolves to one of three outcomes. It never throws and
 * never rejects: every way a worker can fail is already a kind in the taxonomy, and a
 * caller that has to handle both a `ToolError` outcome and an exception is a caller with
 * two error paths, one of which will be wrong.
 *
 * ## The 50ms budget
 *
 * PR-12 allows no main-thread block over 50ms. Everything this function does on the main
 * thread is constant-time: it creates a worker, posts two small messages, sets timers, and
 * handles a handful of small replies. The documents are *transferred* rather than cloned,
 * so the cost of handing over a 50MB file is the cost of handing over a 50-byte one. The
 * one main-thread cost proportional to input is `transferableBuffers`, which is
 * proportional to the number of documents and not to their size.
 *
 * This is also why the bridge takes a factory rather than a worker. Constructing a worker
 * is the caller's business — the URL, the module type and the pooling all belong to
 * `apps/web` — and a factory lets the bridge own the worker's whole life, including
 * terminating it, which is the only reliable way to stop a tool that has stopped
 * listening.
 *
 * ## Deadlines
 *
 * All three are required parameters. None of them has a default, because a default would
 * be a hardcoded limit, and INV-4 and DC-09 require limits to be configurable at runtime
 * without a redeployment. `packages/core` cannot read configuration — it is a leaf and
 * imports nothing — so the numbers arrive from `apps/web`, which gets them from
 * `packages/config`.
 */

import { createError } from '../errors/create.js';
import type { ToolInput, ToolProgress, ToolRunOutcome } from './contract.js';
import type { HostMessage, ToolRunId, WorkerHostPort, WorkerMessageEvent } from './protocol.js';
import { isWorkerMessage, transferableBuffers } from './protocol.js';

/**
 * How long the bridge waits, at each point where a worker can stop answering.
 *
 * Three numbers rather than one, because the three silences mean different things to the
 * user and resolve to different kinds.
 */
export interface ToolRunDeadlines {
  /**
   * From creating the worker to its `ready`. Exceeded means the worker never came up —
   * a failed import, a blocked script — which is `Internal`, our problem, not a timeout
   * the user can do anything about.
   */
  readonly startupMs: number;
  /**
   * From `run` to a settling reply. Exceeded is `Timeout`, and the limit is what the user
   * is told (FR-223, PR-09): the figure that matters is the budget, not the elapsed time.
   */
  readonly runMs: number;
  /**
   * From an abort request to the worker's acknowledgement, after which it is terminated
   * regardless. A tool that does not check `ctx.signal` still stops; it just loses its
   * output, which is what cancellation means anyway.
   */
  readonly abortGraceMs: number;
}

export interface ToolRunRequest<TOptions> {
  readonly input: ToolInput;
  readonly options: TOptions;
  readonly deadlines: ToolRunDeadlines;
  /** Progress, as the worker reports it (UI-04). */
  readonly onProgress?: (progress: ToolProgress) => void;
  /** The caller's cancellation, if it has one. */
  readonly signal?: AbortSignal;
  /**
   * Clone the input instead of transferring it.
   *
   * Transferring detaches the caller's buffers: after the run starts, the main thread's
   * `Uint8Array`s are empty, which is right for INV-6 — the content is in exactly one
   * place — and necessary for PR-12. A caller that needs to run a second tool over the
   * same bytes sets this and pays a copy. Off by default, because the default should be
   * the one that holds the performance budget.
   */
  readonly copyInput?: boolean;
}

/** Run ids are correlation tokens within one page, so a counter is enough. */
let nextRunId = 0;

/**
 * Run a tool module in a worker.
 *
 * `createPort` is called once. If it throws — a bad URL, a blocked worker, a browser
 * without workers at all — that is a startup failure and resolves to `Internal` rather
 * than propagating, so that the caller has one shape to handle.
 */
export function runToolInWorker<TOptions>(
  createPort: () => WorkerHostPort,
  request: ToolRunRequest<TOptions>,
): Promise<ToolRunOutcome> {
  const { deadlines, input, options, onProgress, signal } = request;
  const runId: ToolRunId = String((nextRunId += 1));

  return new Promise<ToolRunOutcome>((resolve) => {
    // Nothing has been created yet, so there is nothing to tear down.
    if (signal?.aborted === true) {
      resolve({ status: 'aborted' });
      return;
    }

    let port: WorkerHostPort;
    try {
      port = createPort();
    } catch {
      resolve({ status: 'failed', error: createError('Internal', {}) });
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onAbortRequested = (): void => {
      // An abort that arrives in the same turn as the run settling. `settle` has already
      // removed this listener, but a signal that fired before it got the chance still
      // lands here, and arming a timer on a finished run leaves one behind.
      if (settled) return;
      // The worker is asked first and terminated only if it does not answer. A tool that
      // checks its signal gets to stop cleanly; one that does not is cut off.
      post({ type: 'abort', runId });
      arm(deadlines.abortGraceMs, () => {
        settle({ status: 'aborted' });
      });
    };

    function settle(outcome: ToolRunOutcome): void {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbortRequested);
      // Unconditional, on every path. A worker that is left running holds its heap and,
      // mid-conversion, a copy of the user's document (INV-6).
      port.terminate();
      resolve(outcome);
    }

    function arm(ms: number, onDeadline: () => void): void {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(onDeadline, ms);
    }

    function post(message: HostMessage<TOptions>, transfer?: readonly ArrayBufferLike[]): void {
      // A worker that has already been terminated must not be posted to, and a browser
      // that rejects the message — a non-cloneable option slipping past `PlainOptions`,
      // a buffer already detached by an earlier run — must not take the page with it.
      if (settled) return;
      try {
        port.postMessage(message, transfer === undefined ? undefined : { transfer });
      } catch {
        settle({ status: 'failed', error: createError('Internal', {}) });
      }
    }

    port.addEventListener('message', (event: WorkerMessageEvent) => {
      const message: unknown = event.data;
      if (!isWorkerMessage(message)) return;

      if (message.type === 'ready') {
        // The run begins here rather than in parallel with startup, so that the run
        // deadline measures the tool and not the worker's script load. A user told an
        // operation timed out after 30 seconds should have had 30 seconds of it.
        arm(deadlines.runMs, () => {
          settle({
            status: 'failed',
            error: createError('Timeout', { limitMs: deadlines.runMs }),
          });
        });
        post(
          { type: 'run', runId, input, options },
          request.copyInput === true ? undefined : transferableBuffers(input.documents),
        );
        return;
      }

      // A reply to a run that is no longer the current one. Cannot happen with one worker
      // per run, but the check costs nothing and a stale reply settling a fresh run would
      // be a long afternoon.
      if (message.runId !== runId) return;

      switch (message.type) {
        case 'progress':
          onProgress?.(message.progress);
          return;
        case 'completed':
          settle({ status: 'completed', output: message.output });
          return;
        case 'failed':
          settle({ status: 'failed', error: message.error });
          return;
        case 'aborted':
          settle({ status: 'aborted' });
          return;
      }
    });

    // `error` is a worker whose script threw where nothing could catch it; `messageerror`
    // is a message that would not deserialise. Both are crashes, and both are ours rather
    // than the user's, so both are `Internal` — the one kind whose detail is empty,
    // because an `ErrorEvent`'s message and filename are exactly what SEC-11 keeps out of
    // an error payload.
    const onCrash = (): void => {
      settle({ status: 'failed', error: createError('Internal', {}) });
    };
    port.addEventListener('error', onCrash);
    port.addEventListener('messageerror', onCrash);

    if (signal !== undefined) {
      signal.addEventListener('abort', onAbortRequested);
    }

    // Startup. A worker killed outright — by the browser reclaiming memory, say — fires no
    // event at all, so silence is the only signal there is. Before `ready` that silence is
    // a startup failure; after it, the run deadline above covers it. Neither can be told
    // apart from a worker that is merely slow, which is why both are deadlines and not
    // detections.
    arm(deadlines.startupMs, () => {
      settle({ status: 'failed', error: createError('Internal', {}) });
    });
  });
}
