/**
 * One run of one tool, from a selection of files to an outcome — D-7, PR-12, UI-04.
 *
 * The 117 lines both islands had in common, and the ones with the most behaviour in them
 * that is easy to get subtly wrong. Read the files, re-check the abort, hand them to the
 * bridge, resolve to one of three outcomes, and report what happened.
 *
 * ## Why this is a plain function and not only a hook
 *
 * `useToolRun` beside it is a thin wrapper that holds the result in component state. All
 * of the judgement is here, in something that takes an abort signal and a worker factory
 * and returns a value — so it can be tested without a renderer, which this project does not
 * install. The two islands that previously held this code were untested for exactly that
 * reason, and "untested" was the wrong answer for the part of the system where a missing
 * abort check loses the user's selection.
 *
 * ## Why it lives in packages/ui rather than apps/web
 *
 * `docs/duplication-report.md` placed this in `apps/web`, on the grounds that it constructs
 * a `Worker` from a module URL and `packages/ui` must not know what a bundle is. That holds
 * for the *construction* and not for the sequence: like `runToolInWorker` in
 * `packages/core`, this takes the factory as a parameter and never names a `Worker`, a URL
 * or `import.meta`. The island still owns the bundle; what it no longer owns is the
 * lifecycle, which is shared interface behaviour and therefore MNT-01's business.
 *
 * ## The abort check between reading and running
 *
 * The single most important line in this file. Documents are *transferred* to the worker
 * rather than cloned, because PR-12 allows no main-thread block over 50ms and cloning 50MB
 * costs 50MB of copying. A transfer detaches the sender's buffers: once a run starts, the
 * `Uint8Array`s the main thread was holding are empty. If a cancel that landed during the
 * read were allowed through to `runToolInWorker`, the user would get their cancellation and
 * a selection whose contents had silently evaporated.
 *
 * ## Why a failure keeps the selection
 *
 * It is not this function's doing — the selection holds file handles rather than contents,
 * and the bytes are read here, at the start of each run, rather than at intake. That is
 * what lets a merge that failed on a damaged file leave the selection intact: the user
 * removes the one file and presses again instead of starting over. See `intake/accept.ts`.
 */

import {
  failureFieldsOf,
  noAnalytics,
  report,
  sizeBandOf,
  type RegisteredToolId,
  type ToolAnalytics,
  type ToolProgress,
  type ToolRunDeadlines,
  type ToolRunOutcome,
  type WorkerHostPort,
} from '@misterpdf/core';
import { runToolInWorker } from '@misterpdf/core';

import type { AcceptedFile } from '../intake/accept.js';
import { readDocuments } from '../intake/read.js';

export interface ToolRunRequest<TOptions> {
  /** Which tool, for the analytics event. The registry's identifier. */
  readonly tool: RegisteredToolId;
  /**
   * How to make the worker.
   *
   * The island's business, because it is the only thing that knows what a bundle is: a
   * `new URL(..., import.meta.url)` is what makes a bundler emit the worker as its own
   * chunk, which is the whole of FR-501.
   */
  readonly createWorker: () => WorkerHostPort;
  readonly deadlines: ToolRunDeadlines;
  /** The files intake accepted, in the order the user arranged them. */
  readonly files: readonly AcceptedFile[];
  readonly options: TOptions;
  readonly signal: AbortSignal;
  /** Progress, including the read phase the bridge cannot see. `undefined` clears it. */
  readonly onProgress: (progress: ToolProgress | undefined) => void;
  readonly analytics?: ToolAnalytics;
  /** The clock, so a test can assert on a duration without waiting for one. */
  readonly now?: () => number;
}

/**
 * Progress over reading the selected files — the aggregation across multiple inputs.
 *
 * Reading is the one part of a run the bridge's deadlines do not cover, and both islands
 * reported it as a single indeterminate blip regardless of how many files there were. A
 * ten-file merge spends a real fraction of its wall-clock time here, and UI-04 asks for
 * determinate progress wherever progress is measurable.
 *
 * **One file is reported indeterminately, several determinately**, and that is a rule about
 * the data rather than an accommodation of either tool. A sequence of one has no measurable
 * progress through it — it is either not started or finished — which is the same reasoning
 * `ToolProgress` already applies when it says a determinate report of nothing is
 * indeterminate. Merge with one file and split with one file get the same report, because
 * they are the same situation.
 *
 * The stage is `load` in both cases, and the tool's own first report is also `load`: the
 * host counts files whose bytes have arrived, the worker counts documents it has parsed.
 * The bar does not jump backwards because the second count starts where the first ended.
 */
function readProgress(completed: number, total: number): ToolProgress {
  if (total <= 1) return { determinacy: 'indeterminate', stage: 'load' };
  return { determinacy: 'determinate', stage: 'load', completed, total };
}

/**
 * Run a tool over a selection.
 *
 * Never throws and never rejects, which is `runToolInWorker`'s contract carried outward: a
 * caller handling both a `failed` outcome and an exception is a caller with two error paths,
 * one of which will be wrong.
 *
 * Four outcomes collapse to three. Cancellation during the read and cancellation during the
 * run are both `aborted`, because they are the same thing to the person who pressed stop.
 */
export async function runTool<TOptions>(
  request: ToolRunRequest<TOptions>,
): Promise<ToolRunOutcome> {
  const { analytics = noAnalytics, files, now = () => Date.now(), onProgress, signal } = request;
  const startedAt = now();
  // FR-702: the selection's combined size, as a band. The sizes intake already measured, so
  // this costs an addition and reads nothing.
  const inputSizeBand = sizeBandOf(files.reduce((total, file) => total + file.sizeBytes, 0));

  // FR-700's "started", before anything can fail: a tab the browser kills for memory sends
  // this and nothing else, and that difference is the count worth having.
  report(analytics, {
    type: 'tool-started',
    tool: request.tool,
    tier: 'client',
    inputCount: files.length,
    inputSizeBand,
  });

  const finish = (outcome: ToolRunOutcome): ToolRunOutcome => {
    onProgress(undefined);
    report(analytics, {
      type: 'tool-run',
      tool: request.tool,
      tier: 'client',
      outcome: outcome.status,
      inputCount: files.length,
      inputSizeBand,
      outputCount: outcome.status === 'completed' ? outcome.output.documents.length : 0,
      // Measured where the user experiences it — from before the files are read, not from
      // when the worker replies.
      durationMs: now() - startedAt,
      ...(outcome.status === 'failed' ? failureFieldsOf(outcome.error) : {}),
    });
    return outcome;
  };

  if (signal.aborted) return finish({ status: 'aborted' });

  onProgress(readProgress(0, files.length));
  const documents = await readDocuments(files, (completed) => {
    onProgress(readProgress(completed, files.length));
  });

  // The line this file exists for. See the heading: letting a cancelled run reach the
  // bridge detaches the caller's buffers and empties the selection the user still needs.
  if (signal.aborted) return finish({ status: 'aborted' });

  const outcome = await runToolInWorker(request.createWorker, {
    input: { documents },
    options: request.options,
    deadlines: request.deadlines,
    onProgress,
    signal,
  });

  return finish(outcome);
}
