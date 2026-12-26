/**
 * The worker bridge — PR-12, DC-06, REL-03, HW-02.
 *
 * Both halves of the protocol are real here. `createFakeWorkerPair` links a host port to
 * a worker port and delivers between them asynchronously, so `runToolInWorker` talks to
 * `serveToolModule` over the same messages a browser would carry, and nothing in the path
 * is stubbed. What is faked is the `Worker` itself — which is the point of declaring the
 * ports structurally, and the reason this suite runs without a browser.
 *
 * The failure cases are the substance. A bridge that carries a successful run is a
 * morning's work; a bridge that turns a worker the browser killed into a sentence a user
 * can act on is the reason this file is long.
 */

import { describe, expect, it } from 'vitest';

import { ERROR_TAXONOMY } from '../errors/taxonomy.js';
import { runToolInWorker } from './bridge.js';
import type { ToolProgress, ToolRunOutcome } from './contract.js';
import {
  createFakeTool,
  createFakeWorkerPair,
  fakeInputDocument,
  fakeToolInput,
  IMPATIENT_DEADLINES,
  PATIENT_DEADLINES,
} from './fixtures.js';
import type { FakeToolOptions, FakeWorkerPair } from './fixtures.js';
import { serveToolModule } from './worker.js';

/**
 * Wire a served fake tool to a bridge and run it.
 *
 * Returns the outcome, the progress the caller saw, and the pair, so a test can assert on
 * the worker's fate as well as on the answer.
 */
function run(
  options: FakeToolOptions,
  overrides: {
    readonly deadlines?: typeof PATIENT_DEADLINES;
    readonly signal?: AbortSignal;
    readonly documents?: number;
    readonly copyInput?: boolean;
    readonly onPair?: (pair: FakeWorkerPair) => void;
  } = {},
): { readonly outcome: Promise<ToolRunOutcome>; readonly progress: ToolProgress[]; readonly pair: FakeWorkerPair } {
  const pair = createFakeWorkerPair();
  serveToolModule(createFakeTool(), pair.worker);
  overrides.onPair?.(pair);

  const progress: ToolProgress[] = [];
  const documents = Array.from({ length: overrides.documents ?? 1 }, (_unused, at) =>
    fakeInputDocument(`document-${String(at)}.pdf`),
  );

  const outcome = runToolInWorker(() => pair.host, {
    input: fakeToolInput(documents),
    options,
    deadlines: overrides.deadlines ?? PATIENT_DEADLINES,
    onProgress: (report) => progress.push(report),
    ...(overrides.signal === undefined ? {} : { signal: overrides.signal }),
    ...(overrides.copyInput === undefined ? {} : { copyInput: overrides.copyInput }),
  });

  return { outcome, progress, pair };
}

describe('runToolInWorker', () => {
  describe('a run that succeeds', () => {
    it('resolves with the output the tool produced', async () => {
      const { outcome } = run({ steps: 1 });
      await expect(outcome).resolves.toEqual({
        status: 'completed',
        output: { documents: [expect.objectContaining({ format: 'pdf' })] },
      });
    });

    it('terminates the worker, so no copy of the document outlives the run (INV-6)', async () => {
      const { outcome, pair } = run({ steps: 1 });
      await outcome;
      expect(pair.isTerminated()).toBe(true);
    });

    it('runs only after the worker reports ready, so the run deadline measures the tool', async () => {
      const { outcome, pair } = run({ steps: 1 });
      await outcome;

      const kinds = pair.postedByWorker.map((posted) => (posted.message as { type: string }).type);
      const hostKinds = pair.postedByHost.map((posted) => (posted.message as { type: string }).type);
      expect(kinds[0]).toBe('ready');
      expect(hostKinds).toEqual(['run']);
    });
  });

  describe('progress (UI-04)', () => {
    it('surfaces every report the tool made, in order', async () => {
      const { outcome, progress } = run({ steps: 3 });
      await outcome;

      expect(progress).toEqual([
        { determinacy: 'determinate', stage: 'process', completed: 1, total: 3 },
        { determinacy: 'determinate', stage: 'process', completed: 2, total: 3 },
        { determinacy: 'determinate', stage: 'process', completed: 3, total: 3 },
      ]);
    });

    /**
     * A tool that scheduled a callback and forgot it must not produce a progress event
     * after a completion event. Every caller would otherwise have to defend against the
     * ordering, and most would not.
     */
    it('drops progress reported after the run has settled', async () => {
      const { outcome, pair } = run({ steps: 2, lateProgress: true });
      await outcome;

      // Asserted on what the worker *posted*, not on what the host received. The host had
      // already terminated the worker by then, so a received-side assertion would pass
      // whether the guard existed or not — the fake, like a browser, delivers nothing to a
      // terminated worker. The guard belongs to `serveToolModule`, so this is where it is
      // observable: no progress message may follow the completion message.
      await new Promise((resolve) => setTimeout(resolve, 10));

      const sequence = pair.postedByWorker.map((posted) => (posted.message as { type: string }).type);
      expect(sequence).toEqual(['ready', 'progress', 'progress', 'completed']);
    });
  });

  describe('the 50ms budget (PR-12)', () => {
    /**
     * The mechanism, asserted directly. Structured-cloning a 50MB document copies 50MB on
     * the main thread; transferring it moves the buffer for nothing. This is the whole
     * reason client tools meet PR-12 on a mid-range Android device, so it is worth a test
     * that fails if someone drops the transfer list while refactoring.
     */
    it('transfers the input buffers rather than copying them', async () => {
      const { outcome, pair } = run({ steps: 1 }, { documents: 3 });
      await outcome;

      const posted = pair.postedByHost.find(
        (entry) => (entry.message as { type: string }).type === 'run',
      );
      expect(posted?.transfer).toHaveLength(3);
    });

    it('transfers the output buffers back the same way', async () => {
      const { outcome, pair } = run({ steps: 1 });
      await outcome;

      const completed = pair.postedByWorker.find(
        (entry) => (entry.message as { type: string }).type === 'completed',
      );
      expect(completed?.transfer).toHaveLength(1);
    });

    it('deduplicates buffers, which postMessage rejects twice over', async () => {
      const shared = fakeInputDocument('shared.pdf');
      const pair = createFakeWorkerPair();
      serveToolModule(createFakeTool(), pair.worker);

      await runToolInWorker(() => pair.host, {
        input: { documents: [shared, shared] },
        options: { steps: 1 },
        deadlines: PATIENT_DEADLINES,
      });

      const posted = pair.postedByHost.find(
        (entry) => (entry.message as { type: string }).type === 'run',
      );
      expect(posted?.transfer).toHaveLength(1);
    });

    it('copies instead, when the caller needs its buffers back', async () => {
      const { outcome, pair } = run({ steps: 1 }, { copyInput: true });
      await outcome;

      const posted = pair.postedByHost.find(
        (entry) => (entry.message as { type: string }).type === 'run',
      );
      expect(posted?.transfer).toBeUndefined();
    });
  });

  describe('cancellation', () => {
    it('reports a stopped run as aborted, not as a failure', async () => {
      const controller = new AbortController();
      const { outcome } = run({ steps: 50 }, { signal: controller.signal });

      await new Promise((resolve) => setTimeout(resolve, 2));
      controller.abort();

      await expect(outcome).resolves.toEqual({ status: 'aborted' });
    });

    it('terminates a tool that ignores its signal, once the grace period is out', async () => {
      const controller = new AbortController();
      const { outcome, pair } = run(
        { steps: 1, hang: true, ignoreAbort: true },
        { signal: controller.signal, deadlines: IMPATIENT_DEADLINES },
      );

      await new Promise((resolve) => setTimeout(resolve, 2));
      controller.abort();

      await expect(outcome).resolves.toEqual({ status: 'aborted' });
      expect(pair.isTerminated()).toBe(true);
    });

    it('starts nothing when the signal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();

      const { outcome, pair } = run({ steps: 1 }, { signal: controller.signal });

      await expect(outcome).resolves.toEqual({ status: 'aborted' });
      expect(pair.postedByHost).toHaveLength(0);
    });
  });

  describe('a tool that fails', () => {
    it('carries a taxonomy error through unchanged', async () => {
      const { outcome } = run({ steps: 1, failWith: 'taxonomy' });
      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'PasswordRequired', detail: {} },
      });
    });

    it('carries one thrown before the first await', async () => {
      const { outcome } = run({ steps: 1, failWith: 'synchronous' });
      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'CorruptDocument', detail: { stage: 'header' } },
      });
    });

    /**
     * REL-03: an operation that exhausts browser memory fails with an explanatory message,
     * not a blank page. That requires the failure to arrive as `OutOfMemory` and not as
     * `Internal`, because the two render differently — one tells the user to try a smaller
     * file, which is something they can do.
     */
    it('resolves a failed allocation to OutOfMemory, at the stage last reported', async () => {
      const { outcome } = run({ steps: 2, failWith: 'out-of-memory' });
      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'OutOfMemory', detail: { stage: 'process' } },
      });
    });

    /**
     * The taxonomy is closed at this boundary rather than merely asserted. A lint rule
     * permits only `throw new ToolErrorException(...)` inside `packages/tools-client`, but
     * it does not bind a WASM module or a dependency, so anything unclassified becomes
     * `Internal` here and a user never meets an unrendered failure.
     */
    it('resolves anything outside the taxonomy to Internal', async () => {
      const { outcome } = run({ steps: 1, failWith: 'untyped' });
      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'Internal', detail: {} },
      });
    });

    it('terminates the worker on the failure path too', async () => {
      const { outcome, pair } = run({ steps: 1, failWith: 'taxonomy' });
      await outcome;
      expect(pair.isTerminated()).toBe(true);
    });
  });

  describe('a worker that fails', () => {
    it('resolves a crashed worker to Internal', async () => {
      const { outcome } = run({ steps: 1, hang: true }, { onPair: (pair) => setTimeout(() => pair.crash(), 2) });
      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'Internal', detail: {} },
      });
    });

    it('resolves an undeserialisable message to Internal', async () => {
      const { outcome } = run(
        { steps: 1, hang: true },
        { onPair: (pair) => setTimeout(() => pair.corruptMessage(), 2) },
      );
      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'Internal', detail: {} },
      });
    });

    it('resolves a worker that cannot be created at all to Internal', async () => {
      const outcome = await runToolInWorker(
        () => {
          throw new Error('worker construction refused');
        },
        { input: fakeToolInput(), options: { steps: 1 }, deadlines: PATIENT_DEADLINES },
      );

      expect(outcome).toEqual({ status: 'failed', error: { kind: 'Internal', detail: {} } });
    });

    /**
     * A worker that never comes up is `Internal` and not `Timeout`, and the difference is
     * the message: a timeout tells the user their document was too much, which is a lie
     * when the worker's script never loaded. This is what the `ready` handshake buys.
     */
    it('resolves a worker that never reports ready to Internal', async () => {
      const pair = createFakeWorkerPair();
      // No `serveToolModule`: a worker whose script failed to load listens to nothing.
      const outcome = await runToolInWorker(() => pair.host, {
        input: fakeToolInput(),
        options: { steps: 1 },
        deadlines: IMPATIENT_DEADLINES,
      });

      expect(outcome).toEqual({ status: 'failed', error: { kind: 'Internal', detail: {} } });
      expect(pair.isTerminated()).toBe(true);
    });

    /**
     * Once the tool is running, silence is a timeout, and the limit the user is told is the
     * limit that was set (FR-223). A worker the browser killed for memory fires no event at
     * all, so there is nothing to detect — only a deadline to expire.
     */
    it('resolves a tool that never settles to Timeout, carrying the limit', async () => {
      const { outcome } = run({ steps: 1, hang: true }, { deadlines: IMPATIENT_DEADLINES });

      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'Timeout', detail: { limitMs: IMPATIENT_DEADLINES.runMs } },
      });
    });

    it('resolves a worker that goes silent mid-run to Timeout', async () => {
      const { outcome } = run(
        { steps: 50 },
        {
          deadlines: IMPATIENT_DEADLINES,
          onPair: (pair) => setTimeout(() => pair.goSilent(), 2),
        },
      );

      await expect(outcome).resolves.toEqual({
        status: 'failed',
        error: { kind: 'Timeout', detail: { limitMs: IMPATIENT_DEADLINES.runMs } },
      });
    });
  });

  describe('what the caller is promised', () => {
    it('never rejects, whatever happened', async () => {
      const cases: FakeToolOptions[] = [
        { steps: 1 },
        { steps: 1, failWith: 'taxonomy' },
        { steps: 1, failWith: 'untyped' },
        { steps: 1, failWith: 'out-of-memory' },
        { steps: 1, hang: true },
      ];

      const outcomes = await Promise.all(
        cases.map(async (options) => run(options, { deadlines: IMPATIENT_DEADLINES }).outcome),
      );

      for (const outcome of outcomes) {
        expect(['completed', 'aborted', 'failed']).toContain(outcome.status);
      }
    });

    /**
     * INV-6 and SEC-11 at the bridge. The fixed detail shapes make this a type error
     * already — there is no free-form field in the taxonomy for a name to sit in — but the
     * bridge is the seam where a document and an error payload are closest together, and
     * the assertion is cheap.
     */
    it('carries no file name or file content in a failure it surfaces', async () => {
      const pair = createFakeWorkerPair();
      serveToolModule(createFakeTool(), pair.worker);

      const outcome = await runToolInWorker(() => pair.host, {
        input: fakeToolInput([fakeInputDocument('patient-record-1983.pdf', [1, 2, 3, 4])]),
        options: { steps: 1, failWith: 'taxonomy' },
        deadlines: PATIENT_DEADLINES,
      });

      const serialised = JSON.stringify(outcome);
      expect(serialised).not.toContain('patient-record');
      expect(serialised).not.toContain('.pdf');
      expect(outcome).toEqual({
        status: 'failed',
        error: { kind: 'PasswordRequired', detail: {} },
      });
    });

    it('only ever yields a kind the taxonomy can render', async () => {
      const { outcome } = run({ steps: 1, failWith: 'untyped' });
      const settled = await outcome;

      expect(settled.status).toBe('failed');
      if (settled.status !== 'failed') return;
      expect(ERROR_TAXONOMY[settled.error.kind]).toBeDefined();
    });
  });
});
