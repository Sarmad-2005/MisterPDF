/**
 * The one spawn site: what every program started through it gets, tested with the shell
 * and the standard utilities rather than an engine, so it runs on any POSIX machine.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { run } from './run.js';
import { withWorkspace } from './workspace.js';

const SHELL = '/bin/sh';
const ENV = '/usr/bin/env';

describe('run', () => {
  let cwd = '';
  beforeAll(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'engines-run-'));
  });
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  const live = (): AbortSignal => new AbortController().signal;

  it('hands the program no environment but its working directory and what it is given', async () => {
    const result = await run({ executable: ENV, args: [], cwd, timeoutMs: 5_000, signal: live(), env: { ONLY: 'this' } });
    const names = result.stdout
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => line.split('=')[0])
      .sort();
    expect(names).toEqual(['HOME', 'ONLY', 'TMPDIR']);
    expect(result.exitCode).toBe(0);
  });

  it('feeds standard input and reports the exit status', async () => {
    const result = await run({
      executable: SHELL,
      args: ['-c', 'read line; echo "got $line"; exit 3'],
      cwd,
      timeoutMs: 5_000,
      signal: live(),
      stdin: new TextEncoder().encode('input\n'),
    });
    expect(result.stdout).toBe('got input\n');
    expect(result.exitCode).toBe(3);
  });

  it('reports a program that is not there as a start failure, without throwing', async () => {
    const result = await run({ executable: path.join(cwd, 'absent'), args: [], cwd, timeoutMs: 5_000, signal: live() });
    expect(result.startFailure).toBe('missing');
    expect(result.exitCode).toBeNull();
  });

  it('kills the whole process group at the deadline, children included (FR-223)', async () => {
    const pidFile = path.join(cwd, 'child.pid');
    const started = Date.now();
    const result = await run({
      executable: SHELL,
      args: ['-c', `sleep 30 & echo $! > ${pidFile}; wait`],
      cwd,
      timeoutMs: 300,
      signal: live(),
    });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
    const child = Number.parseInt(readFileSync(pidFile, 'utf8'), 10);
    // Killed, the orphan is reparented and reaped by init a moment later; until then it is a
    // zombie that still answers signal 0. Wait for the reaping rather than racing it.
    const gone = async (): Promise<boolean> => {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        try {
          process.kill(child, 0);
        } catch {
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    };
    expect(await gone()).toBe(true);
  });

  it('stops when cancelled, and says it was cancelled rather than timed out', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const result = await run({ executable: SHELL, args: ['-c', 'sleep 30'], cwd, timeoutMs: 10_000, signal: controller.signal });
    expect(result.aborted).toBe(true);
    expect(result.timedOut).toBe(false);
  });

  it('keeps only a bounded amount of what a program prints', async () => {
    const result = await run({
      executable: SHELL,
      args: ['-c', 'head -c 1000000 /dev/zero | tr "\\0" x'],
      cwd,
      timeoutMs: 10_000,
      signal: live(),
    });
    expect(result.stdout.length).toBe(64 * 1024);
  });
});

describe('withWorkspace', () => {
  let root = '';
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'engines-workspace-'));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('removes the directory when the work fails, as well as when it succeeds', async () => {
    let seen = '';
    await expect(
      withWorkspace(root, (directory) => {
        seen = directory;
        return Promise.reject(new Error('work-failed'));
      }),
    ).rejects.toThrow('work-failed');
    expect(seen.startsWith(root)).toBe(true);
    await withWorkspace(root, () => Promise.resolve());
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(root)).toEqual([]);
  });
});
