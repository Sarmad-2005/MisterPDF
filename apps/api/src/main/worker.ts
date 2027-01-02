/**
 * A worker process — FR-222, FR-227, DC-07.
 *
 * Refuses to start without a working sandbox and working engines: there is no unisolated
 * way to run a job, so a host whose container runtime is missing, stopped, or lacks the
 * image runs no jobs at all, and says so with a non-zero exit for the supervisor to report.
 * The engines are checked the same way, inside their images, so a worker that would fail
 * a conversion never claims one.
 *
 * The HTML renderer is checked and reported, and is the one exception: a worker that cannot
 * start it still runs every other operation. It is the only engine that refuses to start
 * anywhere but inside a job container, by examining where it is (`CONTAINER_CHECK`), so the
 * same worker that runs every conversion on a host with a stand-in runtime cannot start it
 * there; and HTML to PDF is one tool, where the others are what most conversions need. Each HTML to PDF job such a worker claims fails with the renderer's own
 * refusal, which names the set-up as the cause.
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
const renderer = await available.renderer.availability(call);
if (!renderer.available) {
  process.stderr.write(`worker: the HTML renderer is not available (${renderer.reason}); HTML to PDF jobs will fail\n`);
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
