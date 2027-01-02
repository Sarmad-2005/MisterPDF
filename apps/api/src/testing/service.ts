/**
 * A job service over a private store and work directory, with a clock the suite moves.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  FakeDocumentConverter,
  FakeHtmlRenderer,
  FakeJobSandbox,
  FakeLayoutReader,
  FakeOcrEngine,
  FakePageRasterizer,
  FakePdfStructureTool,
} from '@misterpdf/engines/fakes';

import { JobService, type JobServiceSettings } from '../services/jobs/service.js';
import type { Engines } from '../services/jobs/worker.js';

export interface TestService {
  readonly jobs: JobService;
  readonly root: string;
  readonly storeFile: string;
  readonly settings: JobServiceSettings;
  /** Move the clock forward. */
  advance(ms: number): void;
  /** Another service over the same store and directory: a second process, in effect. */
  another(): JobService;
  dispose(): void;
}

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;

export function testService(overrides: Partial<JobServiceSettings> = {}): TestService {
  const root = mkdtempSync(path.join(tmpdir(), 'api-jobs-'));
  let now = Date.UTC(2026, 11, 29, 12, 0, 0);
  const storeFile = path.join(root, 'state', 'queue.sqlite');
  const settings: JobServiceSettings = {
    workDir: path.join(root, 'work'),
    maxUploadBytes: 1_000_000,
    jobTimeoutMs: 120 * SECOND,
    jobLeaseGraceMs: 30 * SECOND,
    retentionMs: 30 * MINUTE,
    conversionsPerIpPerDay: 20,
    decompression: { maxBytes: 5_000_000, maxArchiveDepth: 3, maxArchiveEntries: 1_000, maxPdfNesting: 100 },
    renderAllowedHosts: [],
    now: () => now,
    ...overrides,
  };
  const opened: JobService[] = [];
  const open = (): JobService => {
    const service = new JobService(storeFile, settings);
    opened.push(service);
    return service;
  };
  return {
    jobs: open(),
    root,
    storeFile,
    settings,
    advance: (ms) => {
      now += ms;
    },
    another: open,
    dispose: () => {
      for (const service of opened) service.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** An upload as the multipart reader would hand it over: in pieces. */
export async function* pieces(bytes: Uint8Array, size = 64 * 1024): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

/** The engines a worker runs with, all fakes: nothing is started, on any machine. */
export function fakeEngines(overrides: Partial<Engines> = {}): Engines {
  return {
    sandbox: new FakeJobSandbox(),
    converter: new FakeDocumentConverter(),
    structure: new FakePdfStructureTool(),
    ocr: new FakeOcrEngine(),
    rasterizer: new FakePageRasterizer(),
    layout: new FakeLayoutReader(),
    renderer: new FakeHtmlRenderer(),
    ocrLanguages: ['english', 'urdu'],
    ...overrides,
  };
}
