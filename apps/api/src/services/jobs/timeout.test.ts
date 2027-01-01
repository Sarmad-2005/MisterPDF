/**
 * A job past its deadline is killed and reaped — FR-223 — through the real container
 * adapter. The stand-in runtime here never finishes a job and records its process id, so
 * the suite can show that process is gone, not merely abandoned, on any machine. The same
 * guarantee against a real container runtime is `packages/engines/src/sandbox/container.test.ts`.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { ContainerJobSandbox } from '@misterpdf/engines';
import { withStartedHang, writeStandInRuntime } from '@misterpdf/engines/testing';

import { pdf } from '../../testing/documents.js';
import { fakeEngines, pieces, testService, type TestService } from '../../testing/service.js';
import { runJob } from './worker.js';

let service: TestService | undefined;
/** One per attempt: a retried attempt gets a fresh stand-in in a fresh directory. */
const runtimeDirs: string[] = [];
afterEach(() => {
  service?.dispose();
  for (const directory of runtimeDirs.splice(0)) rmSync(directory, { recursive: true, force: true });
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
  // The process id is recorded outside the job's directory, which is gone by the time it is read.
  const pid = await withStartedHang(
    () => {
      const directory = mkdtempSync(path.join(tmpdir(), 'api-timeout-'));
      runtimeDirs.push(directory);
      return writeStandInRuntime(directory, { image: 'standin-image', onRun: 'hang' });
    },
    (standIn) => timesOut(standIn.executable, path.dirname(standIn.executable)),
  );
  expect(await gone(pid)).toBe(true);
  expect((await service?.jobs.sweep())?.orphans).toBe(0);
}, 90_000);

/** Submit a job whose program never finishes, run it against a 3-second sandbox, and check how it ended. */
async function timesOut(runtime: string, workRoot: string): Promise<void> {
  service?.dispose();
  service = testService({ now: Date.now });
  const sandbox = new ContainerJobSandbox({
    runtime,
    endpoint: 'unix:///nonexistent/stand-in.sock', // config-exempt: the stand-in ignores the daemon address
    image: 'standin-image',
    memoryBytes: 256 * 1024 * 1024,
    cpuMillis: 1_000,
    pidsLimit: 64,
    timeoutMs: 3_000,
    workRoot,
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
  // Whether or not the program got as far as starting, the job's files are gone.
  expect((await service.jobs.sweep()).orphans).toBe(0);
}
