/**
 * The server tier's HTTP process, with the retention sweep (FR-226).
 *
 * The sweep runs on its own timer, in this process, and depends on nothing a job does: it
 * runs whether or not any worker is alive, and any number of server processes may run it
 * at once, since each of its steps is a single conditional write.
 */

import { createServer } from 'node:http';

import { createRouter } from '../routes/router.js';
import { config, jobService, sandbox } from './wiring.js';

const jobs = jobService();
const containers = sandbox();
const route = createRouter(jobs, {
  publicOrigin: config.publicOrigin,
  trustedProxyHops: config.trustedProxyHops,
  allowedOrigins: config.allowedOrigins,
});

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
}, config.sweepIntervalMs);

const shutdown = (): void => {
  clearInterval(sweep);
  server.close(() => {
    jobs.close();
    process.exit(0);
  });
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
