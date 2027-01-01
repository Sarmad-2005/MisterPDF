/**
 * The container sandbox: what it asks the runtime for, everywhere; what that buys, where a
 * runtime can run.
 *
 * The first half reads the arguments each launch was started with, from a stand-in
 * runtime, so it runs on any machine and fails the moment an isolation switch is dropped.
 *
 * The second half is the evidence FR-227 asks for, and only a real runtime can give it: a
 * job's program cannot open a socket, is not root, cannot write outside its scratch
 * directory, is held to its limits, and is killed and reaped at its deadline. It runs on
 * every CI build, and CI fails if it was skipped there.
 */

import { connect } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { EngineCall } from '../capabilities/engine.js';
import { ECHO_PROGRAM, SCRATCH_INPUT, SCRATCH_OUTPUT, type SandboxProgram } from '../capabilities/job-sandbox.js';
import { run } from '../process/run.js';
import { describeJobSandboxContract, valueOf } from '../testing/contracts.js';
import { TEST_SANDBOX_ENDPOINT, TEST_SANDBOX_IMAGE, usableSandboxRuntime, writeStandInRuntime } from '../testing/sandbox.js';
import { ContainerJobSandbox, type ContainerSettings } from './container.js';


const live = (): EngineCall => ({ signal: new AbortController().signal });

/** Megabytes in bytes, page-aligned so the kernel reports back exactly what was asked for. */
const MEMORY_BYTES = 256 * 1024 * 1024;

const shell = (script: string): SandboxProgram => ({ capability: 'isolation', command: ['sh', '-c', script] });

const roots: string[] = [];
const freshDirectory = (prefix: string): string => {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(directory);
  return directory;
};
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function scratchWith(input: Uint8Array = new TextEncoder().encode('sandbox input')): string {
  const scratch = freshDirectory('engines-sandbox-scratch-');
  writeFileSync(path.join(scratch, SCRATCH_INPUT), input);
  return scratch;
}

const read = (scratch: string, name: string): string => readFileSync(path.join(scratch, name), 'utf8').trim();

/** Wait until a process no longer exists, or two seconds pass. A zombie answers for a moment. */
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

describe('ContainerJobSandbox, what it asks the runtime for', () => {
  const settings = (runtime: string, timeoutMs = 10_000): ContainerSettings => ({
    runtime,
    endpoint: 'unix:///nonexistent/stand-in.sock', // config-exempt: the stand-in ignores the daemon address
    image: 'standin-image',
    memoryBytes: MEMORY_BYTES,
    cpuMillis: 500,
    pidsLimit: 64,
    timeoutMs,
    workRoot: freshDirectory('engines-sandbox-work-'),
    instance: 'standin',
  });

  it('starts every job with every isolation switch, and runs the program in the scratch directory', async () => {
    const standIn = writeStandInRuntime(freshDirectory('engines-standin-'), { image: 'standin-image', onRun: 'execute' });
    const scratch = scratchWith();
    valueOf(await new ContainerJobSandbox(settings(standIn.executable)).run({ scratch, program: ECHO_PROGRAM }, live()));

    const [launch = ''] = readFileSync(standIn.record, 'utf8').split('\n');
    const args = launch.split('\t');
    const after = (flag: string): string | undefined => args[args.indexOf(flag) + 1];

    expect(args[0]).toBe('run');
    expect(after('--network')).toBe('none');
    expect(args).toContain('--read-only');
    expect(after('--tmpfs')).toBe(`/tmp:rw,noexec,nosuid,nodev,size=${MEMORY_BYTES}`);
    expect(after('--user')).toMatch(/^[1-9][0-9]*:[0-9]+$/);
    expect(after('--cap-drop')).toBe('ALL');
    expect(after('--security-opt')).toBe('no-new-privileges');
    expect(after('--memory')).toBe(String(MEMORY_BYTES));
    expect(after('--memory-swap')).toBe(String(MEMORY_BYTES));
    expect(after('--cpus')).toBe('0.5');
    expect(after('--pids-limit')).toBe('64');
    expect(args).toContain('--init');
    expect(after('--log-driver')).toBe('none');
    expect(after('--pull')).toBe('never');
    // Mounted at its own path, so the paths an adapter passes mean the same thing inside.
    expect(after('--mount')).toBe(`type=bind,source=${scratch},target=${scratch}`);
    expect(after('--workdir')).toBe(scratch);
    expect(args).toContain(`HOME=${scratch}`);
    // The private tmpfs, not the workspace: a long workspace path overruns the socket limit.
    expect(args).toContain('TMPDIR=/tmp');
    expect(args.slice(args.indexOf('standin-image') + 1).filter((arg) => arg !== '')).toEqual([...ECHO_PROGRAM.command]);
    expect(read(scratch, SCRATCH_OUTPUT)).toBe('sandbox input');
  });

  it('kills the runtime client at the deadline, reaps it, and reports the limit', async () => {
    const standIn = writeStandInRuntime(freshDirectory('engines-standin-'), { image: 'standin-image', onRun: 'hang' });
    const scratch = scratchWith();
    const began = Date.now();
    const outcome = await new ContainerJobSandbox(settings(standIn.executable, 3_000)).run(
      { scratch, program: ECHO_PROGRAM },
      live(),
    );
    expect(outcome).toEqual({ status: 'failed', error: { kind: 'Timeout', detail: { limitMs: 3_000 } } });
    expect(Date.now() - began).toBeLessThan(15_000);
    const pid = Number(readFileSync(standIn.pids, 'utf8').trim());
    expect(pid).toBeGreaterThan(0);
    expect(await gone(pid)).toBe(true);
  }, 30_000);

  it('stops when the caller cancels, and calls it cancelled rather than failed', async () => {
    const standIn = writeStandInRuntime(freshDirectory('engines-standin-'), { image: 'standin-image', onRun: 'hang' });
    const scratch = scratchWith();
    const controller = new AbortController();
    const running = new ContainerJobSandbox(settings(standIn.executable)).run(
      { scratch, program: ECHO_PROGRAM },
      { signal: controller.signal },
    );
    for (let waited = 0; !existsSync(path.join(scratch, 'pid')) && waited < 5_000; waited += 25) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    controller.abort();
    expect(await running).toEqual({ status: 'aborted' });
    expect(await gone(Number(read(scratch, 'pid')))).toBe(true);
  });

  it('reports a runtime it cannot start as missing rather than throwing', async () => {
    const sandbox = new ContainerJobSandbox(settings(path.join(freshDirectory('engines-none-'), 'no-runtime')));
    expect(await sandbox.availability(live())).toEqual({ available: false, reason: 'missing' });
    expect(await sandbox.run({ scratch: scratchWith(), program: ECHO_PROGRAM }, live())).toEqual({
      status: 'failed',
      error: { kind: 'EngineFailure', detail: { capability: 'isolation', exitCode: null } },
    });
  });
});

// ---------------------------------------------------------------------------------------

const workRoot = freshDirectory('engines-sandbox-real-');
const runtime = await usableSandboxRuntime(workRoot);

/** A deployment name of this run's own, so its reaping touches nothing else on the host. */
const INSTANCE = `test-${process.pid}-${Date.now()}`;

const realSettings = (overrides: Partial<ContainerSettings> = {}): ContainerSettings => ({
  runtime: runtime ?? '/nonexistent',
  endpoint: TEST_SANDBOX_ENDPOINT,
  image: TEST_SANDBOX_IMAGE,
  memoryBytes: MEMORY_BYTES,
  cpuMillis: 500,
  pidsLimit: 64,
  timeoutMs: 30_000,
  workRoot,
  instance: INSTANCE,
  ...overrides,
});

describeJobSandboxContract(() => new ContainerJobSandbox(realSettings()), {
  skipped: runtime === undefined,
  slow: true,
});

describe.skipIf(runtime === undefined)('ContainerJobSandbox against a real runtime (FR-227, SEC-02)', () => {
  const sandbox = new ContainerJobSandbox(realSettings());

  /** Run a shell script in a job and return its scratch directory. */
  async function inJob(script: string): Promise<string> {
    const scratch = scratchWith();
    valueOf(await sandbox.run({ scratch, program: shell(script) }, live()));
    return scratch;
  }

  /** The control: whether this host can reach the address the job is about to try. */
  const hostReaches = (host: string, port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const socket = connect({ host, port, timeout: 3_000 });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve(false);
      });
      socket.once('error', () => resolve(false));
    });

  beforeAll(async () => {
    expect(await sandbox.availability(live())).toMatchObject({ available: true });
  }, 120_000);

  it('gives the job no network: no interface up but loopback, and no socket reaches anything', async () => {
    const PUBLIC_RESOLVER = '1.1.1.1'; // config-exempt: FR-227 test case, a public address the job must not reach
    const control = await hostReaches(PUBLIC_RESOLVER, 53);
    const scratch = await inJob(
      [
        // Some kernels (Docker Desktop's among them) create dormant tunnel devices in every
        // network namespace; they are never up. What matters is that nothing but loopback is.
        'for i in /sys/class/net/*; do [ -d "$i" ] && [ $(( $(cat "$i/flags") & 1 )) -eq 1 ] && echo "${i##*/}"; done > interfaces',
        `if nc -w 3 ${PUBLIC_RESOLVER} 53 </dev/null; then echo reached; else echo blocked; fi > tcp`,
        `if wget -q -T 3 -O /dev/null http://${PUBLIC_RESOLVER}/; then echo reached; else echo blocked; fi > http`,
        'if nslookup example.com >/dev/null 2>&1; then echo reached; else echo blocked; fi > dns',
      ].join('\n'),
    );
    expect(read(scratch, 'interfaces')).toBe('lo');
    expect(read(scratch, 'tcp'), `the host itself ${control ? 'can' : 'cannot'} reach it`).toBe('blocked');
    expect(read(scratch, 'http')).toBe('blocked');
    expect(read(scratch, 'dns')).toBe('blocked');
  }, 60_000);

  it('runs the job as a user that is not root, with no capabilities and no way to gain any', async () => {
    const scratch = await inJob(
      [
        'id -u > uid',
        "grep '^CapEff:' /proc/self/status | cut -f2 > capabilities",
        "grep '^NoNewPrivs:' /proc/self/status | cut -f2 > no-new-privileges",
      ].join('\n'),
    );
    expect(Number(read(scratch, 'uid'))).not.toBe(0);
    expect(read(scratch, 'capabilities')).toMatch(/^0+$/);
    expect(read(scratch, 'no-new-privileges')).toBe('1');
  }, 60_000);

  it('lets the job write its scratch directory and a private in-memory /tmp, and nothing else', async () => {
    const scratch = await inJob(
      [
        'if touch /etc/probe 2>/dev/null; then echo writable; else echo read-only; fi > root',
        'if touch /var/tmp/probe 2>/dev/null; then echo writable; else echo read-only; fi > var-tmp',
        'grep " /tmp " /proc/mounts | cut -d " " -f 3,4 > tmp',
        'if touch "$PWD/probe" 2>/dev/null; then echo writable; else echo read-only; fi > scratch',
      ].join('\n'),
    );
    expect(read(scratch, 'root')).toBe('read-only');
    expect(read(scratch, 'var-tmp')).toBe('read-only');
    // Writable, but private and in memory: never the host's disk, and no exec from it.
    const [fsType = '', options = ''] = read(scratch, 'tmp').split(' ');
    expect(fsType).toBe('tmpfs');
    expect(options.split(',')).toEqual(expect.arrayContaining(['noexec', 'nosuid', 'nodev']));
    expect(read(scratch, 'scratch')).toBe('writable');
  }, 60_000);

  it('holds the job to its memory, swap, CPU and process limits', async () => {
    const scratch = await inJob(
      ['memory.max', 'memory.swap.max', 'cpu.max', 'pids.max']
        .map((file) => `cat /sys/fs/cgroup/${file} > ${file}`)
        .join('\n'),
    );
    expect(read(scratch, 'memory.max')).toBe(String(MEMORY_BYTES));
    expect(read(scratch, 'memory.swap.max')).toBe('0');
    const [quota = '', period = ''] = read(scratch, 'cpu.max').split(' ');
    expect(Number(quota) / Number(period)).toBeCloseTo(0.5);
    expect(read(scratch, 'pids.max')).toBe('64');
  }, 60_000);

  it('reports a job killed for memory as out of memory', async () => {
    const scratch = scratchWith();
    const outcome = await sandbox.run(
      { scratch, program: shell('x=$(head -c 600000000 /dev/zero | tr "\\0" x); echo ${#x}') },
      live(),
    );
    expect(outcome).toEqual({ status: 'failed', error: { kind: 'OutOfMemory', detail: { stage: 'process' } } });
  }, 120_000);

  it('kills a job at its deadline and reaps it: no container and no process is left (FR-223)', async () => {
    const timed = new ContainerJobSandbox(realSettings({ timeoutMs: 3_000 }));
    const began = Date.now();
    const outcome = await timed.run({ scratch: scratchWith(), program: { capability: 'isolation', command: ['sleep', '6011'] } }, live());
    expect(outcome).toEqual({ status: 'failed', error: { kind: 'Timeout', detail: { limitMs: 3_000 } } });
    expect(Date.now() - began).toBeLessThan(30_000);

    const containers = await run({
      executable: runtime ?? '',
      args: ['--host', TEST_SANDBOX_ENDPOINT, 'ps', '--all', '--quiet', '--filter', `label=misterpdf.sandbox=${INSTANCE}`],
      cwd: workRoot,
      timeoutMs: 30_000,
      signal: new AbortController().signal,
    });
    expect(containers.exitCode).toBe(0);
    expect(containers.stdout.trim()).toBe('');

    const processes = await run({
      executable: '/bin/ps',
      args: ['-A', '-o', 'args='],
      cwd: workRoot,
      timeoutMs: 30_000,
      signal: new AbortController().signal,
    });
    expect(processes.stdout).not.toContain('sleep 6011');
  }, 60_000);

  it('reaps a job whose worker is gone, without that worker (FR-226)', async () => {
    const orphaned = new ContainerJobSandbox(realSettings({ timeoutMs: 60_000 }));
    const running = orphaned.run({ scratch: scratchWith(), program: { capability: 'isolation', command: ['sleep', '6012'] } }, live());
    // The sweep is a different process from the worker that started the job; a second
    // adapter instance over the same deployment is that, here.
    const sweep = new ContainerJobSandbox(realSettings());
    let reaped = 0;
    for (let waited = 0; reaped === 0 && waited < 30_000; waited += 250) {
      reaped = valueOf(await sweep.reapStale(0, live()));
      if (reaped === 0) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(reaped).toBe(1);
    expect((await running).status).toBe('failed');
    expect(valueOf(await sweep.reapStale(0, live()))).toBe(0);
  }, 60_000);
});
