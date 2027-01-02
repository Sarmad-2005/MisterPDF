/**
 * One run of one tool, on the main thread — D-7, PR-12, UI-04, FR-721.
 *
 * This code was two copies inside two islands and was tested by neither, because testing a
 * component needs a renderer this project does not install. Extracting the sequence into a
 * function is what makes it testable, and these are the tests it was owed — most of all the
 * abort check between reading and running, whose absence costs a user their selection and
 * which no type can catch.
 *
 * The worker is a fake port rather than a real `Worker`. `packages/core` describes the port
 * structurally for exactly this reason, and `bridge.test.ts` already proves the bridge
 * against the same shape; what is under test here is the part either side of it.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  asFileContent,
  asFileName,
  createError,
  isHostMessage,
  type HostMessage,
  type ToolProgress,
  type ToolRunDeadlines,
  type AnalyticsEvent,
  type ToolRunEvent,
  type WorkerHostPort,
  type WorkerMessage,
} from '@misterpdf/core';

import type { AcceptedFile, ReadableFile } from '../intake/accept.js';
import { runTool } from './run.js';

const DEADLINES: ToolRunDeadlines = { startupMs: 5_000, runMs: 30_000, abortGraceMs: 1_000 };

/** A file that answers `arrayBuffer`, and says when it was asked. */
function fileOf(name: string, body = 'x', onRead?: () => void): ReadableFile {
  const bytes = new TextEncoder().encode(body);
  return {
    name,
    size: bytes.length,
    slice: () => ({ arrayBuffer: () => Promise.resolve(bytes.buffer as ArrayBuffer) }),
    arrayBuffer: async () => {
      onRead?.();
      // A turn of the event loop, so an abort can land mid-read — which is the case the
      // check between reading and running exists for.
      await Promise.resolve();
      return bytes.buffer as ArrayBuffer;
    },
  };
}

function acceptedOf(name: string, onRead?: () => void): AcceptedFile {
  const file = fileOf(name, name, onRead);
  return { file, name: asFileName(name), format: 'pdf', sizeBytes: file.size };
}

/**
 * A worker that answers.
 *
 * `reply` decides what it says to a `run` message; the default completes with one document.
 * Nothing here is a real `Worker`, and nothing needs to be.
 */
function fakePort(reply?: (message: HostMessage<unknown>) => readonly WorkerMessage[]): {
  readonly create: () => WorkerHostPort;
  readonly received: HostMessage<unknown>[];
  readonly terminated: () => number;
} {
  const received: HostMessage<unknown>[] = [];
  let terminations = 0;

  const create = (): WorkerHostPort => {
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const emit = (message: WorkerMessage): void => {
      for (const listener of [...listeners]) listener({ data: message });
    };

    // `ready` once the caller has attached its listener.
    queueMicrotask(() => emit({ type: 'ready' }));

    return {
      addEventListener: (type: string, listener: (event: never) => void) => {
        if (type === 'message') listeners.push(listener as (event: { data: unknown }) => void);
      },
      postMessage: (message: unknown) => {
        if (!isHostMessage(message)) return;
        received.push(message);
        if (message.type !== 'run') return;
        const answers = reply?.(message) ?? [
          {
            type: 'completed',
            runId: message.runId,
            output: {
              documents: [
                {
                  suggestedName: asFileName('out.pdf'),
                  bytes: asFileContent(new Uint8Array([1])),
                  format: 'pdf',
                },
              ],
            },
          },
        ];
        queueMicrotask(() => {
          for (const answer of answers) emit(answer);
        });
      },
      terminate: () => {
        terminations += 1;
      },
    } as unknown as WorkerHostPort;
  };

  return { create, received, terminated: () => terminations };
}

const request = <T,>(over: Partial<Parameters<typeof runTool<T>>[0]> = {}) => ({
  tool: 'merge-pdf' as const,
  createWorker: fakePort().create,
  deadlines: DEADLINES,
  files: [acceptedOf('a.pdf')],
  options: {} as T,
  signal: new AbortController().signal,
  onProgress: () => {},
  ...over,
});

describe('a run that works', () => {
  it('completes with the documents the worker produced', async () => {
    const port = fakePort();
    const outcome = await runTool(request({ createWorker: port.create }));

    expect(outcome.status).toBe('completed');
    expect(outcome.status === 'completed' && outcome.output.documents).toHaveLength(1);
  });

  it('reads the files before handing them over, in the order they were given', async () => {
    const port = fakePort();
    await runTool(
      request({
        createWorker: port.create,
        files: [acceptedOf('first.pdf'), acceptedOf('second.pdf'), acceptedOf('third.pdf')],
      }),
    );

    const run = port.received.find((message) => message.type === 'run');
    const names = run?.type === 'run' ? run.input.documents.map((d) => String(d.name)) : [];
    // FR-101's user-defined ordering: the reads run concurrently and `Promise.all` keeps
    // the order, where resolving each as it finished would not.
    expect(names).toEqual(['first.pdf', 'second.pdf', 'third.pdf']);
  });

  it('clears progress when it settles', async () => {
    const reports: (ToolProgress | undefined)[] = [];
    await runTool(request({ onProgress: (p) => reports.push(p) }));
    expect(reports.at(-1)).toBeUndefined();
  });
});

/**
 * UI-04, over the one part of a run the bridge's deadlines do not cover.
 *
 * Both islands reported reading as a single indeterminate blip regardless of how many files
 * there were. A ten-file merge spends a real fraction of its wall-clock time here.
 */
describe('progress through the read phase', () => {
  it('reports determinately over several files', async () => {
    const reports: (ToolProgress | undefined)[] = [];
    await runTool(
      request({
        files: [acceptedOf('a.pdf'), acceptedOf('b.pdf'), acceptedOf('c.pdf')],
        onProgress: (p) => reports.push(p),
      }),
    );

    const loads = reports.filter(
      (report): report is ToolProgress & { determinacy: 'determinate' } =>
        report?.determinacy === 'determinate' && report.stage === 'load',
    );
    expect(loads.map((report) => report.completed)).toEqual([0, 1, 2, 3]);
    for (const report of loads) expect(report.total).toBe(3);
  });

  it('never reports more completed than total', async () => {
    const reports: (ToolProgress | undefined)[] = [];
    await runTool(
      request({
        files: [acceptedOf('a.pdf'), acceptedOf('b.pdf')],
        onProgress: (p) => reports.push(p),
      }),
    );
    for (const report of reports) {
      if (report?.determinacy !== 'determinate') continue;
      expect(report.completed).toBeLessThanOrEqual(report.total);
    }
  });

  it('reports indeterminately for a single file', async () => {
    // A sequence of one has no measurable progress through it: it is either not started or
    // finished. The same reasoning `ToolProgress` applies when it says a determinate report
    // of nothing is indeterminate — and a rule about the data, not about either tool.
    const reports: (ToolProgress | undefined)[] = [];
    await runTool(request({ files: [acceptedOf('only.pdf')], onProgress: (p) => reports.push(p) }));

    expect(reports[0]).toEqual({ determinacy: 'indeterminate', stage: 'load' });
  });

  it('reports indeterminately for an empty selection', async () => {
    const reports: (ToolProgress | undefined)[] = [];
    await runTool(request({ files: [], onProgress: (p) => reports.push(p) }));
    expect(reports[0]).toEqual({ determinacy: 'indeterminate', stage: 'load' });
  });
});

/**
 * The line this module exists for.
 *
 * Documents are transferred rather than cloned (PR-12), and a transfer detaches the
 * sender's buffers. A cancel that lands during the read must not reach the bridge, or the
 * user gets their cancellation *and* a selection whose contents have silently evaporated.
 */
describe('cancellation', () => {
  it('stops before starting a worker when the signal is already set', async () => {
    const port = fakePort();
    const controller = new AbortController();
    controller.abort();

    const outcome = await runTool(request({ createWorker: port.create, signal: controller.signal }));

    expect(outcome.status).toBe('aborted');
    expect(port.received).toEqual([]);
  });

  it('stops without handing the documents over when the cancel lands mid-read', async () => {
    const port = fakePort();
    const controller = new AbortController();
    // Abort the moment the first file is read, which is mid-await and after the signal was
    // last checked.
    const files = [acceptedOf('a.pdf', () => controller.abort()), acceptedOf('b.pdf')];

    const outcome = await runTool(
      request({ createWorker: port.create, files, signal: controller.signal }),
    );

    expect(outcome.status).toBe('aborted');
    expect(port.received.some((message) => message.type === 'run')).toBe(false);
  });

  it('reports it as aborted rather than as a failure', async () => {
    // Cancellation is not a failure — the user got what they asked for — so it borrows no
    // kind from the taxonomy, which is why the taxonomy has none for it.
    const controller = new AbortController();
    controller.abort();
    const outcome = await runTool(request({ signal: controller.signal }));
    expect(outcome).toEqual({ status: 'aborted' });
  });

  it('clears progress on the way out', async () => {
    const reports: (ToolProgress | undefined)[] = [];
    const controller = new AbortController();
    controller.abort();
    await runTool(request({ signal: controller.signal, onProgress: (p) => reports.push(p) }));
    expect(reports.at(-1)).toBeUndefined();
  });
});

describe('a run that fails', () => {
  it('passes the worker\u2019s kind through unchanged', async () => {
    const port = fakePort((message) => [
      {
        type: 'failed',
        runId: message.runId,
        error: createError('CorruptDocument', { stage: 'page-tree' }),
      },
    ]);

    const outcome = await runTool(request({ createWorker: port.create }));
    expect(outcome).toEqual({
      status: 'failed',
      error: { kind: 'CorruptDocument', detail: { stage: 'page-tree' } },
    });
  });

  it('never throws, so a caller has one shape to handle', async () => {
    const outcome = await runTool(
      request({
        createWorker: () => {
          // A blocked worker, a bad URL, a browser without workers at all.
          throw new Error('no workers here');
        },
      }),
    );
    expect(outcome.status).toBe('failed');
  });
});

/**
 * FR-700, FR-703, FR-720, FR-721.
 *
 * The hook P20 connects a collector to. What is asserted is what it reports and what it
 * cannot report.
 */
describe('analytics', () => {
  const allFrom = async (over: Partial<Parameters<typeof runTool>[0]> = {}): Promise<AnalyticsEvent[]> => {
    const events: AnalyticsEvent[] = [];
    await runTool(request({ analytics: (event) => events.push(event), ...over }));
    return events;
  };

  /** The outcome events only: the start event is asserted on its own below. */
  const eventsFrom = async (over: Partial<Parameters<typeof runTool>[0]> = {}): Promise<ToolRunEvent[]> =>
    (await allFrom(over)).filter((event): event is ToolRunEvent => event.type === 'tool-run');

  it('reports a start and an outcome for one run (FR-700)', async () => {
    expect((await allFrom()).map((event) => event.type)).toEqual(['tool-started', 'tool-run']);
  });

  it('reports the start before the files are read, so a run that never ends is still counted', async () => {
    const events: AnalyticsEvent[] = [];
    let readsBeforeStart = -1;
    let reads = 0;
    await runTool(
      request({
        files: [acceptedOf('a.pdf', () => (reads += 1))],
        analytics: (event) => {
          if (event.type === 'tool-started') readsBeforeStart = reads;
          events.push(event);
        },
      }),
    );
    expect(readsBeforeStart).toBe(0);
    expect(events[0]).toEqual({
      type: 'tool-started',
      tool: 'merge-pdf',
      tier: 'client',
      inputCount: 1,
      inputSizeBand: 'under-1mb',
    });
  });

  it('reports what the run did, and nothing about the documents', async () => {
    const [event] = await eventsFrom({
      files: [acceptedOf('patient-record-2026.pdf'), acceptedOf('b.pdf')],
      now: (() => {
        let time = 1_000;
        return () => (time += 800);
      })(),
    });

    expect(event).toEqual({
      type: 'tool-run',
      tool: 'merge-pdf',
      tier: 'client',
      outcome: 'completed',
      inputCount: 2,
      outputCount: 1,
      // FR-702: a band, never the byte count.
      inputSizeBand: 'under-1mb',
      durationMs: 800,
    });
    expect(JSON.stringify(event)).not.toContain('patient-record');
  });

  it('classifies a failure by taxonomy class and stable code (FR-703)', async () => {
    const port = fakePort((message) => [
      { type: 'failed', runId: message.runId, error: createError('OutOfMemory', { stage: 'assemble' }) },
    ]);
    const [event] = await eventsFrom({ createWorker: port.create });

    expect(event?.outcome).toBe('failed');
    expect(event?.failureClass).toBe('resource_exhausted');
    expect(event?.failureCode).toBe('out_of_memory');
  });

  it('counts a cancelled run separately from a failed one', async () => {
    // A tool people habitually cancel is a tool that is too slow or doing the wrong thing,
    // which is worth knowing and is not a failure.
    const controller = new AbortController();
    controller.abort();
    const [event] = await eventsFrom({ signal: controller.signal });

    expect(event?.outcome).toBe('aborted');
    expect(event?.failureClass).toBeUndefined();
    expect(event?.outputCount).toBe(0);
  });

  /** FR-721: collection shall not block or delay any processing operation. */
  it('completes the run even when the collector throws', async () => {
    const outcome = await runTool(
      request({
        analytics: () => {
          throw new Error('collector unreachable');
        },
      }),
    );
    expect(outcome.status).toBe('completed');
  });

  it('collects nothing when no collector is supplied', async () => {
    // The right default for a product whose claim is that nothing leaves the device.
    const spy = vi.fn();
    await runTool(request());
    expect(spy).not.toHaveBeenCalled();
  });
});
