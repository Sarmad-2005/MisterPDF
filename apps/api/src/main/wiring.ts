/**
 * Building the server tier's parts from configuration. The only place `apiConfig` is read.
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { apiConfig, type ApiConfig } from '@misterpdf/config/api';
import { ContainerJobSandbox } from '@misterpdf/engines';

import { JobService } from '../services/jobs/service.js';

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
    instance: Buffer.from(config.queuePath).toString('base64url').slice(-40),
  });
}

export const workerName = (): string => `worker-${randomBytes(8).toString('hex')}`;
