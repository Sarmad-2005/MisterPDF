/**
 * A job past its deadline is killed and reaped — FR-223 — through the real container
 * adapter. The stand-in runtime here never finishes a job and records its process id, so
 * the suite can show that process is gone, not merely abandoned, on any machine. The same
 * guarantee against a real container runtime is `packages/engines/src/sandbox/container.test.ts`.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { ContainerJobSandbox } from '@misterpdf/engines';
import { writeStandInRuntime } from '@misterpdf/engines/testing';

import { pdf } from '../../testing/documents.js';
import { fakeEngines, pieces, testService, type TestService } from '../../testing/service.js';
import { runJob } from './worker.js';

let service: TestService | undefined;
let runtimeDir = '';
afterEach(() => {
  service?.dispose();
  rmSync(runtimeDir, { recursive: true, force: true });
});

async function gone(pid: number): Promise<boolean> {
  for (let waited = 0; waited < 2_000; waited += 50) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

it('kills a job at its deadline, reaps its process, fails it as a timeout, and deletes its files', async () => {
  service = testService({ now: Date.now });
  runtimeDir = mkdtempSync(path.join(tmpdir(), 'api-timeout-'));
  const standIn = writeStandInRuntime(runtimeDir, { image: 'standin-image', onRun: 'hang' });
  const sandbox = new ContainerJobSandbox({
    runtime: standIn.executable,
    endpoint: 'unix:///nonexistent/stand-in.sock', // config-exempt: the stand-in ignores the daemon address
    image: 'standin-image',
    memoryBytes: 256 * 1024 * 1024,
    cpuMillis: 1_000,
    pidsLimit: 64,
    timeoutMs: 3_000,
    workRoot: runtimeDir,
    instance: 'timeout-test',
  });

  const submitted = await service.jobs.submit({ operation: 'echo', client: 'ipv4 test', content: pieces(pdf()) });
  if (!submitted.ok) throw new Error('refused');
  const job = service.jobs.claim('worker-a');
  if (job === undefined) throw new Error('nothing to claim');

  const began = Date.now();
  await runJob(service.jobs, fakeEngines({ sandbox }), 'worker-a', job, 60_000);
  expect(Date.now() - began).toBeLessThan(15_000);
  expect(service.jobs.status(job.id)).toEqual({
    ok: true,
    value: { id: job.id, status: 'failed', error: { kind: 'Timeout', detail: { limitMs: 3_000 } } },
  });
  // The stand-in records its pid outside the job's directory, which is gone by now.
  const pid = Number(readFileSync(standIn.pids, 'utf8').trim());
  expect(pid).toBeGreaterThan(0);
  expect(await gone(pid)).toBe(true);
  expect((await service.jobs.sweep()).orphans).toBe(0);
}, 30_000);
