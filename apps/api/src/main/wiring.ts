/**
 * Building the server tier's parts from configuration. The only place `apiConfig` is read.
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { apiConfig, type ApiConfig } from '@misterpdf/config/api';
import {
  ContainerJobSandbox,
  ContainerLauncher,
  LibreOfficeConverter,
  PdfiumRasterizer,
  QpdfStructureTool,
  TesseractOcrEngine,
} from '@misterpdf/engines';

import { JobService } from '../services/jobs/service.js';
import type { Engines } from '../services/jobs/worker.js';

export const config: ApiConfig = apiConfig;

export function jobService(): JobService {
  mkdirSync(config.workDir, { recursive: true, mode: 0o700 });
  return new JobService(config.queuePath, {
    workDir: config.workDir,
    maxUploadBytes: config.maxUploadBytes,
    jobTimeoutMs: config.jobTimeoutMs,
    jobLeaseGraceMs: config.jobLeaseGraceMs,
    retentionMs: config.retentionMs,
    conversionsPerIpPerDay: config.conversionsPerIpPerDay,
    decompression: config.decompression,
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
    ocrLanguages: config.engines.ocrLanguages,
  };
}

export const workerName = (): string => `worker-${randomBytes(8).toString('hex')}`;
