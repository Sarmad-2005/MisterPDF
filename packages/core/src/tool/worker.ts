/**
 * The worker side of the bridge: run one tool module, speak the protocol.
 *
 * This is what a worker entry point calls. It knows nothing about which tool it is
 * serving — the entry point imports a module and hands it over — so there is one of these
 * rather than forty-one, which is MNT-02: adding a tool modifies no existing tool module
 * and no plumbing.
 */

import { createError, isToolError, ToolErrorException } from '../errors/create.js';
import type { ToolError } from '../errors/create.js';
import type { ToolContext, ToolModule, ToolProgress, ToolStage } from './contract.js';
import type { HostMessage, WorkerMessage, WorkerMessageEvent, WorkerSelfPort } from './protocol.js';
import { isHostMessage, transferableBuffers } from './protocol.js';

/**
 * Turn whatever a tool threw into a `ToolError`.
 *
 * Every failure anywhere resolves to one of the fixed kinds — that is the rule, and this
 * is where it is made true for the client tier rather than merely asserted. A tool is
 * supposed to throw `ToolErrorException` and a lint rule in `packages/tools-client`
 * permits nothing else, but a lint rule does not bind a WASM module, a dependency, or the
 * engine inside a `pdf-lib` call. So the taxonomy is closed here, at the boundary, by
 * construction.
 *
 * `RangeError` maps to `OutOfMemory`. That is the error a browser raises when an
 * allocation fails — `new Uint8Array(n)` beyond what the heap can give — and HW-02 puts
 * client tools inside 512MB for files up to 50MB, so it is a failure users will actually
 * meet on the mid-range Android device the performance budgets are measured on. REL-03
 * requires it to produce an explanatory message rather than a blank page, which it cannot
 * do while it is classified as `Internal`.
 *
 * The stage comes from the last progress report, which is why `ToolStage` is an alias of
 * `MemoryStage` and not a copy of it: the user is told the operation ran out of memory
 * while assembling the result because that is where the tool last said it was.
 */
function classify(thrown: unknown, stage: ToolStage): ToolError {
  if (thrown instanceof ToolErrorException) return thrown.error;
  if (isToolError(thrown)) return thrown;
  if (thrown instanceof RangeError) return createError('OutOfMemory', { stage });
  return createError('Internal', {});
}

/**
 * Serve a tool module over a worker port.
 *
 * Returns a teardown function. Nothing in production calls it — a worker is terminated
 * rather than tidied — but a test that installed a server on a fake port needs to take it
 * off again, and a listener that outlives its test is how a suite starts failing in an
 * order-dependent way.
 *
 * One run at a time. A second `run` while one is in flight is not a queue to build here:
 * concurrency belongs to whoever owns the pool of workers, and silently serialising would
 * make a caller's timeout fire for reasons it cannot see. It is answered with `Internal`,
 * because it is our bug and not the user's.
 */
export function serveToolModule<TOptions>(
  module: ToolModule<TOptions>,
  port: WorkerSelfPort,
): () => void {
  let active: { readonly runId: string; readonly controller: AbortController } | undefined;

  const send = (message: WorkerMessage, transfer?: readonly ArrayBufferLike[]): void => {
    port.postMessage(message, transfer === undefined ? undefined : { transfer });
  };

  const run = async (request: Extract<HostMessage<TOptions>, { type: 'run' }>): Promise<void> => {
    const { runId } = request;

    if (active !== undefined) {
      send({ type: 'failed', runId, error: createError('Internal', {}) });
      return;
    }

    const controller = new AbortController();
    active = { runId, controller };

    // Progress reports are dropped once the run has settled. A tool that reports after
    // returning is doing something slightly wrong, but it is not worth failing a user's
    // operation over, and the alternative — a progress event arriving after a completion
    // event — is a thing every caller would have to defend against.
    let settled = false;
    let stage: ToolStage = 'load';

    const ctx: ToolContext = {
      onProgress: (progress: ToolProgress): void => {
        if (settled) return;
        stage = progress.stage;
        send({ type: 'progress', runId, progress });
      },
      signal: controller.signal,
    };

    try {
      // Inside the `try` so that a tool which throws synchronously — one whose `run` is
      // not actually `async` — is caught by the same path as one that rejects.
      const output = await module.run(request.input, request.options, ctx);
      settled = true;
      send({ type: 'completed', runId, output }, transferableBuffers(output.documents));
    } catch (thrown: unknown) {
      settled = true;
      // A tool that was asked to stop and did so reports having stopped, whatever it
      // threw on the way out. `AbortError`, a taxonomy error, a bare string: once the
      // signal is set, the user's answer is "it stopped", not "it failed".
      if (controller.signal.aborted) {
        send({ type: 'aborted', runId });
      } else {
        send({ type: 'failed', runId, error: classify(thrown, stage) });
      }
    } finally {
      active = undefined;
    }
  };

  const listener = (event: WorkerMessageEvent): void => {
    const message: unknown = event.data;
    if (!isHostMessage<TOptions>(message)) return;

    if (message.type === 'abort') {
      if (active !== undefined && active.runId === message.runId) {
        active.controller.abort();
      }
      return;
    }

    // Deliberately not awaited: the listener returns at once and the run proceeds on its
    // own. `run` handles all of its own failures, so there is no rejection to lose.
    void run(message);
  };

  port.addEventListener('message', listener);

  // Sent last, once the listener is installed, so that a `run` arriving the instant the
  // host sees `ready` cannot land before anything is listening for it.
  send({ type: 'ready' });

  return () => {
    port.removeEventListener('message', listener);
  };
}
