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

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  engineHosts,
  startProgram,
  TEST_ENGINES_IMAGE,
  TEST_LAYOUT_IMAGE,
  TEST_SANDBOX_ENDPOINT,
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

/** Where the engine programs are, as the runtime will see them. */
interface EngineBinaries {
  readonly office: string;
  readonly structure: string;
  readonly ocr: string;
  readonly rasterize: string;
  readonly layout: string;
  readonly htmlRender: string;
  /** The image the layout program is in, where it has one of its own; else the sandbox's. */
  readonly layoutImage?: string;
}

/**
 * Engine programs for the stand-in runtime, which runs commands on this host: each answers
 * its version probe as the real one does, and does nothing else — these suites run `echo`
 * jobs, and a worker refuses to start unless its engines answer.
 */
function standInEngines(directory: string): EngineBinaries {
  const program = (name: string, banner: string): string => {
    const file = path.join(directory, name);
    writeFileSync(file, `#!/bin/sh\necho '${banner}'\n`, { mode: 0o755 });
    return file;
  };
  return {
    office: program('soffice', 'LibreOffice 26.8.3.1 680(Build:1)'),
    structure: program('qpdf', 'qpdf version 12.2.0'),
    // Answers `--list-langs` too, with the same line: the probe reads every word of it.
    ocr: program('tesseract', 'tesseract 5.5.0 eng urd'),
    rasterize: program('misterpdf-pages', 'pypdfium2 5.16.1 (pdfium 8216)'),
    layout: program('misterpdf-layout', 'docling 2.159.2 (docling-core 2.110.0)'),
    // Answers its version, and then cannot start outside a container: the worker reports that
    // and runs every other operation, which is what these suites run.
    htmlRender: program('chromium', 'Chromium 131.0.6778.85 built on Debian'),
  };
}

/** Every variable a worker process reads, for this deployment. Nothing inherited. */
function workerEnvironment(where: Deployment, runtime: string, image: string, binaries: EngineBinaries): Record<string, string> {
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
    // The analytics service's variables: the worker never opens the store, but the server
    // tier's configuration is validated whole at boot, so a worker without them refuses to start.
    ANALYTICS_STORE_URL: `sqlite:${path.join(where.root, 'analytics.sqlite')}`,
    ANALYTICS_MAX_BATCH_EVENTS: '50',
    ANALYTICS_RAW_RETENTION_MONTHS: '14',
    ANALYTICS_REPORTING_CURRENCY: 'USD',
    RATE_LIMIT_ANALYTICS_BATCHES_PER_MINUTE: '600',
    API_TRUSTED_PROXY_HOPS: '0',
    API_ALLOWED_ORIGINS: 'https://misterpdf.test', // config-exempt: a site origin the worker never serves, under test
    API_SANDBOX_RUNTIME: runtime,
    API_SANDBOX_ENDPOINT: TEST_SANDBOX_ENDPOINT,
    API_SANDBOX_IMAGE: image,
    API_SANDBOX_MEMORY_MB: '2048',
    API_SANDBOX_CPU_MILLIS: '1000',
    API_SANDBOX_PIDS_LIMIT: '512',
    API_MAX_DECOMPRESSED_MB: '250',
    API_MAX_ARCHIVE_DEPTH: '3',
    API_MAX_ARCHIVE_ENTRIES: '10000',
    API_MAX_PDF_NESTING_DEPTH: '100',
    ENGINE_OFFICE_CONVERSION: 'libreoffice',
    ENGINE_OFFICE_BINARY: binaries.office,
    ENGINE_PDF_STRUCTURE: 'qpdf',
    ENGINE_PDF_STRUCTURE_BINARY: binaries.structure,
    ENGINE_OCR: 'tesseract',
    ENGINE_OCR_BINARY: binaries.ocr,
    ENGINE_OCR_LANGUAGES: 'eng,urd',
    ENGINE_RASTERIZE: 'pdfium',
    ENGINE_RASTERIZE_BINARY: binaries.rasterize,
    ENGINE_LAYOUT: 'docling',
    ENGINE_LAYOUT_BINARY: binaries.layout,
    ENGINE_LAYOUT_IMAGE: binaries.layoutImage ?? image,
    ENGINE_LAYOUT_CPU_MILLIS: '1000',
    ENGINE_LAYOUT_MAX_PAGES: '15',
    ENGINE_LAYOUT_REFLOW_MAX_PAGES: '60',
    ENGINE_HTML_RENDER: 'chromium',
    ENGINE_HTML_RENDER_BINARY: binaries.htmlRender,
    ENGINE_HTML_RENDER_ALLOWED_HOSTS: '',
    ENGINE_HTML_RENDER_MAX_FETCH_MB: '20',
    ENGINE_HTML_RENDER_MAX_REQUESTS: '200',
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
  renderAllowedHosts: [],
});

function startWorkerProcess(where: Deployment, runtime: string, image: string, binaries: EngineBinaries): RunningProcess {
  const worker = startProgram({
    executable: process.execPath,
    args: [WORKER],
    cwd: where.root,
    env: workerEnvironment(where, runtime, image, binaries),
    timeoutMs: 120_000,
    signal: new AbortController().signal,
  });
  started.push(worker);
  return worker;
}

/** Submit the jobs, run two workers over them, and return each job's record once all are done. */
async function runThroughTwoWorkers(where: Deployment, runtime: string, image: string, binaries: EngineBinaries) {
  const jobs = new JobService(where.queueFile, settings(where));
  try {
    const submitted: { id: string; input: Buffer }[] = [];
    for (let index = 0; index < JOBS; index += 1) {
      const input = pdf(`% job ${index}`);
      const result = await jobs.submit({ operation: 'echo', client: 'ipv4 test', content: pieces(input) });
      if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
      submitted.push({ id: result.value.job.id, input });
    }

    startWorkerProcess(where, runtime, image, binaries);
    startWorkerProcess(where, runtime, image, binaries);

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
    const results = await runThroughTwoWorkers(where, standIn.executable, 'standin-image', standInEngines(where.root));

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

// The engines image, because that is what a worker runs jobs in: it refuses to start unless
// LibreOffice, qpdf, Tesseract and PDFium answer inside it, and Docling in the layout image.
const office = (await engineHosts('office-conversion')).find((host) => host.name === 'container');
const structure = (await engineHosts('pdf-structure')).find((host) => host.name === 'container');
const ocr = (await engineHosts('ocr')).find((host) => host.name === 'container');
const rasterize = (await engineHosts('rasterize')).find((host) => host.name === 'container');
const layout = (await engineHosts('layout-analysis')).find((host) => host.name === 'container');
const htmlRender = (await engineHosts('html-render')).find((host) => host.name === 'container');
const runtimeDir = mkdtempSync(path.join(tmpdir(), 'api-workers-runtime-'));
roots.push(runtimeDir);
const runtime = await usableSandboxRuntime(runtimeDir);
const realEngines =
  office?.executable === undefined ||
  structure?.executable === undefined ||
  ocr?.executable === undefined ||
  rasterize?.executable === undefined ||
  layout?.executable === undefined ||
  htmlRender?.executable === undefined ||
  runtime === undefined
    ? undefined
    : {
        office: office.executable,
        structure: structure.executable,
        ocr: ocr.executable,
        rasterize: rasterize.executable,
        layout: layout.executable,
        htmlRender: htmlRender.executable,
        layoutImage: TEST_LAYOUT_IMAGE,
      };

describe.skipIf(realEngines === undefined)('two worker processes, each job in a real container (FR-227)', () => {
  it('runs every job exactly once, isolated, with its output intact', async () => {
    const where = deployment();
    const results = await runThroughTwoWorkers(where, runtime ?? '', TEST_ENGINES_IMAGE, realEngines ?? standInEngines(where.root));
    for (const { record, scratch, input } of results) {
      expect(record?.status).toBe('completed');
      expect(record?.attempts).toBe(1);
      expect(readFileSync(path.join(scratch, 'output'))).toEqual(input);
    }
    expect(new Set(results.map(({ record }) => record?.claimedBy)).size).toBe(2);
  }, 180_000);
});
