/**
 * Two worker processes, one queue — DC-07, INV-3, FR-222.
 *
 * Real processes, started from the built worker (`dist/worker.js`, which `make verify`
 * builds before it tests), over one job store and one work directory, sharing nothing in
 * memory because they are separate processes. Every job must be run exactly once, by one
 * of them, with its output intact — the only coordination between them being the store.
 *
 * Run twice: against a stand-in runtime, which works on any machine and counts how many
 * times each job's program actually ran; and against a real container runtime where one
 * runs, so the pipeline is proven end to end inside real isolation.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  startProgram,
  TEST_SANDBOX_ENDPOINT,
  TEST_SANDBOX_IMAGE,
  usableSandboxRuntime,
  writeStandInRuntime,
  type RunningProcess,
} from '@misterpdf/engines/testing';

import { pdf } from '../testing/documents.js';
import { pieces } from '../testing/service.js';
import { JobService, type JobServiceSettings } from '../services/jobs/service.js';

const WORKER = fileURLToPath(new URL('../../dist/worker.js', import.meta.url));
const JOBS = 12;

const roots: string[] = [];
const started: RunningProcess[] = [];
afterEach(async () => {
  for (const worker of started.splice(0)) {
    worker.stop();
    await worker.done;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

interface Deployment {
  readonly root: string;
  readonly workDir: string;
  readonly queueFile: string;
}

function deployment(): Deployment {
  const root = mkdtempSync(path.join(tmpdir(), 'api-workers-'));
  roots.push(root);
  return { root, workDir: path.join(root, 'work'), queueFile: path.join(root, 'state', 'queue.sqlite') };
}

/** Every variable a worker process reads, for this deployment. Nothing inherited. */
function workerEnvironment(where: Deployment, runtime: string, image: string): Record<string, string> {
  return {
    API_PORT: '4000',
    API_PUBLIC_ORIGIN: 'https://api.misterpdf.test', // config-exempt: an origin the worker never serves, under test
    API_WORK_DIR: where.workDir,
    QUEUE_URL: `sqlite:${where.queueFile}`,
    API_MAX_UPLOAD_MB: '25',
    API_JOB_TIMEOUT_SECONDS: '60',
    API_JOB_LEASE_GRACE_SECONDS: '30',
    API_MAX_CONCURRENT_CONVERSIONS: '2',
    API_WORKER_POLL_MS: '50',
    RETENTION_MAX_MINUTES: '30',
    RETENTION_SWEEP_INTERVAL_SECONDS: '60',
    RATE_LIMIT_CONVERSIONS_PER_IP_PER_DAY: '1000',
    API_TRUSTED_PROXY_HOPS: '0',
    API_SANDBOX_RUNTIME: runtime,
    API_SANDBOX_ENDPOINT: TEST_SANDBOX_ENDPOINT,
    API_SANDBOX_IMAGE: image,
    API_SANDBOX_MEMORY_MB: '256',
    API_SANDBOX_CPU_MILLIS: '500',
    API_SANDBOX_PIDS_LIMIT: '64',
    API_MAX_DECOMPRESSED_MB: '250',
    API_MAX_ARCHIVE_DEPTH: '3',
    API_MAX_ARCHIVE_ENTRIES: '10000',
    API_MAX_PDF_NESTING_DEPTH: '100',
  };
}

const settings = (where: Deployment): JobServiceSettings => ({
  workDir: where.workDir,
  maxUploadBytes: 25_000_000,
  jobTimeoutMs: 60_000,
  jobLeaseGraceMs: 30_000,
  retentionMs: 30 * 60_000,
  conversionsPerIpPerDay: 1_000,
  decompression: { maxBytes: 250_000_000, maxArchiveDepth: 3, maxArchiveEntries: 10_000, maxPdfNesting: 100 },
});

function startWorkerProcess(where: Deployment, runtime: string, image: string): RunningProcess {
  const worker = startProgram({
    executable: process.execPath,
    args: [WORKER],
    cwd: where.root,
    env: workerEnvironment(where, runtime, image),
    timeoutMs: 120_000,
    signal: new AbortController().signal,
  });
  started.push(worker);
  return worker;
}

/** Submit the jobs, run two workers over them, and return each job's record once all are done. */
async function runThroughTwoWorkers(where: Deployment, runtime: string, image: string) {
  const jobs = new JobService(where.queueFile, settings(where));
  try {
    const submitted: { id: string; input: Buffer }[] = [];
    for (let index = 0; index < JOBS; index += 1) {
      const input = pdf(`% job ${index}`);
      const result = await jobs.submit({ operation: 'echo', client: 'ipv4 test', content: pieces(input) });
      if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
      submitted.push({ id: result.value.job.id, input });
    }

    startWorkerProcess(where, runtime, image);
    startWorkerProcess(where, runtime, image);

    for (let waited = 0; waited < 90_000; waited += 100) {
      const statuses = submitted.map(({ id }) => jobs.record(id)?.status);
      if (statuses.every((status) => status === 'completed' || status === 'failed')) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return submitted.map(({ id, input }) => ({ id, input, record: jobs.record(id), scratch: path.join(where.workDir, 'jobs', id) }));
  } finally {
    jobs.close();
  }
}

describe('two worker processes over one queue (DC-07)', () => {
  it('has a built worker to start', () => {
    expect(existsSync(WORKER), `${WORKER} is missing: run make build`).toBe(true);
  });

  it('runs every job exactly once between them, with no shared in-process state', async () => {
    const where = deployment();
    const standIn = writeStandInRuntime(where.root, { image: 'standin-image', onRun: 'execute', delaySeconds: 0.2 });
    const results = await runThroughTwoWorkers(where, standIn.executable, 'standin-image');

    for (const { record, scratch, input } of results) {
      expect(record?.status).toBe('completed');
      expect(record?.attempts).toBe(1);
      // The program ran once for this job, by the stand-in's own count.
      expect(readFileSync(path.join(scratch, 'runs'), 'utf8').trim().split('\n')).toEqual(['run']);
      expect(readFileSync(path.join(scratch, 'output'))).toEqual(input);
    }
    // Both processes took work: the queue was shared, not drained by whichever started first.
    expect(new Set(results.map(({ record }) => record?.claimedBy)).size).toBe(2);
  }, 120_000);
});

const runtimeDir = mkdtempSync(path.join(tmpdir(), 'api-workers-runtime-'));
roots.push(runtimeDir);
const runtime = await usableSandboxRuntime(runtimeDir);

describe.skipIf(runtime === undefined)('two worker processes, each job in a real container (FR-227)', () => {
  it('runs every job exactly once, isolated, with its output intact', async () => {
    const where = deployment();
    const results = await runThroughTwoWorkers(where, runtime ?? '', TEST_SANDBOX_IMAGE);
    for (const { record, scratch, input } of results) {
      expect(record?.status).toBe('completed');
      expect(record?.attempts).toBe(1);
      expect(readFileSync(path.join(scratch, 'output'))).toEqual(input);
    }
    expect(new Set(results.map(({ record }) => record?.claimedBy)).size).toBe(2);
  }, 180_000);
});
