/**
 * The server tier's HTTP process, with the retention sweeps (FR-226, FR-725).
 *
 * The sweeps run on their own timer, in this process, and depend on nothing a job does:
 * they run whether or not any worker is alive, and any number of server processes may run
 * them at once, since each of their steps is a single conditional write or an idempotent
 * replacement.
 */

import { createServer } from 'node:http';

import { createRouter } from '../routes/router.js';
import { analyticsService, config, jobService, sandbox } from './wiring.js';

const analytics = analyticsService();
const jobs = jobService(analytics);
const containers = sandbox();
const route = createRouter(
  jobs,
  {
    publicOrigin: config.publicOrigin,
    trustedProxyHops: config.trustedProxyHops,
    allowedOrigins: config.allowedOrigins,
  },
  { port: analytics, settings: { maxBodyBytes: config.analytics.maxBodyBytes } },
);

const server = createServer((request, response) => void route(request, response));
server.requestTimeout = config.jobTimeoutMs;
server.listen(config.port);

let sweeping = false;
const sweep = setInterval(() => {
  if (sweeping) return;
  sweeping = true;
  jobs.sweep(containers).catch(() => undefined).finally(() => {
    sweeping = false;
  });
  // FR-725: roll the day's events up and delete raw ones past retention. Synchronous and
  // local; a failure is the next sweep's to retry, and never the job sweep's problem.
  try {
    analytics.sweep();
  } catch {
    // Retried on the next interval.
  }
}, config.sweepIntervalMs);

const shutdown = (): void => {
  clearInterval(sweep);
  server.close(() => {
    jobs.close();
    analytics.close();
    process.exit(0);
  });
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
