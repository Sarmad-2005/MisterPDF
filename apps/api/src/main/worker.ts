/**
 * A worker process — FR-222, FR-227, DC-07.
 *
 * Refuses to start without a working sandbox and working engines: there is no unisolated
 * way to run a job, so a host whose container runtime is missing, stopped, or lacks the
 * image runs no jobs at all, and says so with a non-zero exit for the supervisor to report.
 * The engines are checked the same way, inside their images, so a worker that would fail
 * a conversion never claims one.
 */

import { startWorker } from '../services/jobs/worker.js';
import { config, engines, jobService, workerName } from './wiring.js';

const EXIT_NO_SANDBOX = 3; // config-exempt: an exit status for the process supervisor, not a tunable

const available = engines();
const call = { signal: new AbortController().signal };
const checks = [
  ['the job sandbox', await available.sandbox.availability(call)],
  ['the office conversion engine', await available.converter.availability(call)],
  ['the PDF structure engine', await available.structure.availability(call)],
  ['the OCR engine', await available.ocr.availability(call)],
  ['the page rasteriser', await available.rasterizer.availability(call)],
  ['the layout engine', await available.layout.availability(call)],
] as const;
for (const [what, availability] of checks) {
  if (!availability.available) {
    process.stderr.write(`worker: ${what} is not available (${availability.reason}); no job will run\n`);
    process.exit(EXIT_NO_SANDBOX);
  }
}

const jobs = jobService();
const worker = startWorker(jobs, available, {
  workerId: workerName(),
  concurrency: config.maxConcurrentJobs,
  pollMs: config.workerPollMs,
  jobTimeoutMs: config.jobTimeoutMs,
});

const shutdown = (): void => {
  void worker.stop().then(() => {
    jobs.close();
    process.exit(0);
  });
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
