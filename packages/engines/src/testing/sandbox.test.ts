/**
 * `withStartedHang`, the rule the deadline suites use: an attempt whose stand-in was killed
 * before it started is retried, and one that never starts is a failure, not a pass.
 */

import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { withStartedHang, writeStandInRuntime, type StandInRuntime } from './sandbox.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const fresh = (): StandInRuntime => {
  const root = mkdtempSync(path.join(tmpdir(), 'engines-hang-'));
  roots.push(root);
  return writeStandInRuntime(root, { image: 'standin-image', onRun: 'hang' });
};

describe('withStartedHang', () => {
  it('retries an attempt whose run never started, with a fresh stand-in, and returns the run that did', async () => {
    const seen: string[] = [];
    const pid = await withStartedHang(fresh, (standIn) => {
      seen.push(standIn.pids);
      // The third attempt's run starts before its deadline; the first two are killed first.
      if (seen.length === 3) appendFileSync(standIn.pids, '4242\n');
      return Promise.resolve();
    });
    expect(pid).toBe(4242);
    expect(new Set(seen).size).toBe(3);
  });

  it('fails when no attempt’s run ever starts, rather than passing without having checked anything', async () => {
    let attempts = 0;
    await expect(
      withStartedHang(fresh, () => {
        attempts += 1;
        return Promise.resolve();
      }),
    ).rejects.toThrow(/never started/);
    expect(attempts).toBe(5);
  });

  it('lets an attempt’s own failure through at once', async () => {
    await expect(withStartedHang(fresh, () => Promise.reject(new Error('not a timeout')))).rejects.toThrow('not a timeout');
  });
});
