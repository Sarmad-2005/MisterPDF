/**
 * A worker process — FR-222, FR-227, DC-07.
 *
 * Refuses to start without a working sandbox: there is no unisolated way to run a job, so a
 * host whose container runtime is missing, stopped, or lacks the image runs no jobs at all,
 * and says so with a non-zero exit for the supervisor to report.
 */

import { startWorker } from '../services/jobs/worker.js';
import { config, jobService, sandbox, workerName } from './wiring.js';

const EXIT_NO_SANDBOX = 3; // config-exempt: an exit status for the process supervisor, not a tunable

const containers = sandbox();
const availability = await containers.availability({ signal: new AbortController().signal });
if (!availability.available) {
  process.stderr.write(`worker: the job sandbox is not available (${availability.reason}); no job will run unisolated\n`);
  process.exit(EXIT_NO_SANDBOX);
}

const jobs = jobService();
const worker = startWorker(jobs, containers, {
  workerId: workerName(),
  concurrency: config.maxConcurrentJobs,
  pollMs: config.workerPollMs,
});

const shutdown = (): void => {
  void worker.stop().then(() => {
    jobs.close();
    process.exit(0);
  });
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
