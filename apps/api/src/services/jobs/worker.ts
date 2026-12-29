/**
 * The worker loop — FR-222, FR-223, FR-227, DC-07.
 *
 * Asks the job service for a job, runs its program in the sandbox, and tells the service
 * how it ended. That is all it does, and it remembers nothing between jobs: the job comes
 * from the store, the files are in the job's directory, the outcome goes back to the store.
 * So a worker can be killed at any moment and another started anywhere, and the only
 * consequence is the job it was holding, which the sweep fails when its lease runs out.
 *
 * The deadline is the sandbox's: the job is killed and reaped there (FR-223), and the
 * worker records the `Timeout` it reports.
 */

import { createError } from '@misterpdf/core';
import type { JobSandbox } from '@misterpdf/engines';

import type { ClaimedJob, JobService } from './service.js';

export interface WorkerSettings {
  /** This process's name in the store, so a lease records who holds it. Random per start. */
  readonly workerId: string;
  /** Jobs this worker runs at once (`API_MAX_CONCURRENT_CONVERSIONS`). */
  readonly concurrency: number;
  /** How long an idle worker waits before asking again (`API_WORKER_POLL_MS`). */
  readonly pollMs: number;
}

export interface RunningWorker {
  /** Stop claiming, let running jobs finish, and resolve when they have. */
  stop(): Promise<void>;
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });

/** Run one claimed job to its end and record that end. Never throws. */
export async function runJob(jobs: JobService, sandbox: JobSandbox, worker: string, job: ClaimedJob): Promise<void> {
  try {
    const outcome = await sandbox.run(
      { scratch: job.scratch, program: job.operation.program },
      { signal: new AbortController().signal },
    );
    if (outcome.status === 'completed') await jobs.complete(job.id, worker);
    else if (outcome.status === 'failed') await jobs.fail(job.id, worker, outcome.error);
    else await jobs.fail(job.id, worker, createError('Internal', {}));
  } catch {
    await jobs.fail(job.id, worker, createError('Internal', {})).catch(() => false);
  }
}

export function startWorker(jobs: JobService, sandbox: JobSandbox, settings: WorkerSettings): RunningWorker {
  const stopping = new AbortController();
  const running = new Set<Promise<void>>();

  const loop = async (): Promise<void> => {
    while (!stopping.signal.aborted) {
      if (running.size >= settings.concurrency) {
        await Promise.race([...running]);
        continue;
      }
      let job: ClaimedJob | undefined;
      try {
        job = jobs.claim(settings.workerId);
      } catch {
        job = undefined;
      }
      if (job === undefined) {
        await pause(settings.pollMs, stopping.signal);
        continue;
      }
      const task = runJob(jobs, sandbox, settings.workerId, job).finally(() => running.delete(task));
      running.add(task);
    }
  };
  const looping = loop();

  return {
    async stop() {
      stopping.abort();
      await looping;
      await Promise.all([...running]);
    },
  };
}
