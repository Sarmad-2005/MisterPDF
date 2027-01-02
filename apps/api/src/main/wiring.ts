/**
 * Building the server tier's parts from configuration. The only place `apiConfig` is read.
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { apiConfig, type ApiConfig } from '@misterpdf/config/api';
import {
  ChromiumHtmlRenderer,
  ContainerJobSandbox,
  ContainerLauncher,
  DoclingLayoutEngine,
  LibreOfficeConverter,
  PdfiumRasterizer,
  QpdfStructureTool,
  TesseractOcrEngine,
} from '@misterpdf/engines';

import { AnalyticsService } from '../services/analytics/service.js';
import { JobService } from '../services/jobs/service.js';
import type { Engines } from '../services/jobs/worker.js';

export const config: ApiConfig = apiConfig;

const MILLIS_PER_CORE = 1_000; // config-exempt: unit conversion, not a tunable limit

/**
 * The analytics service (FR-700 to FR-715). Its own store, apart from the job store; every
 * server process opens the same file, as with the queue.
 */
export function analyticsService(): AnalyticsService {
  return new AnalyticsService(config.analytics.storePath, {
    maxBatchEvents: config.analytics.maxBatchEvents,
    rawRetentionMonths: config.analytics.rawRetentionMonths,
    reportingCurrency: config.analytics.reportingCurrency,
    batchesPerClientPerMinute: config.analytics.batchesPerClientPerMinute,
  });
}

/** The job service. `analytics` is where it reports refusals only it sees (FR-715). */
export function jobService(analytics?: AnalyticsService): JobService {
  mkdirSync(config.workDir, { recursive: true, mode: 0o700 });
  return new JobService(config.queuePath, {
    ...(analytics === undefined ? {} : { analytics: analytics.record }),
    workDir: config.workDir,
    maxUploadBytes: config.maxUploadBytes,
    jobTimeoutMs: config.jobTimeoutMs,
    jobLeaseGraceMs: config.jobLeaseGraceMs,
    retentionMs: config.retentionMs,
    conversionsPerIpPerDay: config.conversionsPerIpPerDay,
    decompression: config.decompression,
    renderAllowedHosts: config.engines.htmlRenderAllowedHosts,
  });
}

/**
 * The sandbox every job runs in. Its `instance` is derived from the job store's location,
 * so every process of one deployment agrees on it and the sweep reaps only that
 * deployment's containers.
 */
export function sandbox(): ContainerJobSandbox {
  const runtimeDir = path.join(config.workDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  return new ContainerJobSandbox({
    ...config.sandbox,
    timeoutMs: config.jobTimeoutMs,
    workRoot: runtimeDir,
    instance: instance(),
  });
}

const instance = (): string => Buffer.from(config.queuePath).toString('base64url').slice(-40);

/**
 * Every engine a worker runs jobs with. The adapters are handed a `ContainerLauncher`, so
 * each engine program starts in a container of its own, under the sandbox's limits, and
 * never on the host (FR-227). Their workspaces live under the work directory, which is
 * ephemeral storage (DC-08), and are removed however each call ends.
 */
export function engines(): Engines {
  const engineRoot = path.join(config.workDir, 'engines');
  mkdirSync(engineRoot, { recursive: true, mode: 0o700 });
  const launcher = new ContainerLauncher({ ...config.sandbox, clientRoot: engineRoot, instance: instance() });
  const common = { launcher, workRoot: engineRoot, timeoutMs: config.jobTimeoutMs };
  return {
    sandbox: sandbox(),
    converter: new LibreOfficeConverter({ ...common, executable: config.engines.officeBinary }),
    structure: new QpdfStructureTool({ ...common, executable: config.engines.pdfStructureBinary }),
    ocr: new TesseractOcrEngine({
      ...common,
      executable: config.engines.ocrBinary,
      languages: config.engines.ocrLanguages,
    }),
    rasterizer: new PdfiumRasterizer({
      ...common,
      executable: config.engines.rasterizeBinary,
      maxPageBytes: config.decompression.maxBytes,
    }),
    layout: new DoclingLayoutEngine({
      ...common,
      // Its own image and CPU allowance, under every other limit the sandbox sets.
      launcher: new ContainerLauncher({
        ...config.sandbox,
        image: config.engines.layoutImage,
        cpuMillis: config.engines.layoutCpuMillis,
        clientRoot: engineRoot,
        instance: instance(),
      }),
      executable: config.engines.layoutBinary,
      maxPages: { tables: config.engines.layoutMaxPages, reflow: config.engines.reflowMaxPages },
      threads: Math.ceil(config.engines.layoutCpuMillis / MILLIS_PER_CORE),
    }),
    renderer: new ChromiumHtmlRenderer({
      ...common,
      executable: config.engines.htmlRenderBinary,
      allowedHosts: config.engines.htmlRenderAllowedHosts,
      maxFetchBytes: config.engines.htmlRenderMaxFetchBytes,
      maxRequests: config.engines.htmlRenderMaxRequests,
    }),
    ocrLanguages: config.engines.ocrLanguages,
  };
}

export const workerName = (): string => `worker-${randomBytes(8).toString('hex')}`;
