/**
 * The job service — FR-220 to FR-230, DC-07.
 *
 * Every path through a job's life, against a fake sandbox and a clock the suite moves:
 * accepted and refused uploads, the queue, the single-use download, the quota and its
 * runtime override, and the sweep that clears what nothing else did.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import type { AnalyticsEvent } from '@misterpdf/core';
import { FakeJobSandbox } from '@misterpdf/engines/fakes';

import { docx, pdf, zip } from '../../testing/documents.js';
import { fakeEngines, MINUTE, pieces, SECOND, testService, type TestService } from '../../testing/service.js';
import type { JobService } from './service.js';
import { runJob } from './worker.js';

let service: TestService;
afterEach(() => service.dispose());

const CLIENT = 'ipv4 203.0.113.7'; // config-exempt: a documentation address (RFC 5737), the quota unit under test
const OTHER_CLIENT = 'ipv4 203.0.113.8'; // config-exempt: a documentation address (RFC 5737), the quota unit under test

async function submitted(jobs: JobService, bytes: Uint8Array = pdf(), client = CLIENT) {
  const result = await jobs.submit({ operation: 'echo', client, content: pieces(bytes) });
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.value;
}

/** Claim the next job and run it to its end with `sandbox`. */
async function work(jobs: JobService, sandbox = new FakeJobSandbox(), worker = 'worker-a'): Promise<string | undefined> {
  const job = jobs.claim(worker);
  if (job !== undefined) await runJob(jobs, fakeEngines({ sandbox }), worker, job, 60_000);
  return job?.id;
}

const jobFiles = (s: TestService): string[] => {
  const dir = path.join(s.settings.workDir, 'jobs');
  return existsSync(dir) ? readdirSync(dir) : [];
};

describe('an accepted job, end to end', () => {
  it('queues, runs, completes, downloads once, and leaves nothing behind (FR-222, FR-225, FR-230)', async () => {
    service = testService();
    const { jobs } = service;
    const input = pdf();
    const { job, downloadToken } = await submitted(jobs, input);
    expect(job).toEqual({ id: job.id, status: 'queued', position: 0 });
    expect(job.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(downloadToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    expect(await work(jobs)).toBe(job.id);
    expect(jobs.status(job.id)).toEqual({ ok: true, value: { id: job.id, status: 'completed' } });

    const download = await jobs.openDownload(downloadToken);
    if (!download.ok || download.value.kind !== 'ready') throw new Error('not ready');
    expect(download.value.format).toBe('pdf');
    expect(download.value.bytes).toBe(input.length);
    await download.value.release();

    expect(jobFiles(service)).toEqual([]);
    expect(jobs.status(job.id)).toEqual({ ok: true, value: { id: job.id, status: 'downloaded' } });
    expect(await jobs.openDownload(downloadToken)).toEqual({
      ok: false,
      error: { kind: 'InvalidInput', detail: { expectation: 'download-link' } },
    });
  });

  it('answers a download asked for too early with the job, and does not spend the token', async () => {
    service = testService();
    const { jobs } = service;
    const { job, downloadToken } = await submitted(jobs);
    expect(await jobs.openDownload(downloadToken)).toEqual({
      ok: true,
      value: { kind: 'pending', job: { id: job.id, status: 'queued', position: 0 } },
    });
    await work(jobs);
    expect(await jobs.openDownload(downloadToken)).toMatchObject({ ok: true, value: { kind: 'ready' } });
  });

  it('reports queue position to each job behind the first (FR-224)', async () => {
    service = testService();
    const first = await submitted(service.jobs);
    const second = await submitted(service.jobs);
    const third = await submitted(service.jobs);
    expect([first, second, third].map(({ job }) => job.position)).toEqual([0, 1, 2]);
  });

  it('refuses tokens and identifiers that were never issued, whatever their shape', async () => {
    service = testService();
    for (const token of ['', 'x', 'A'.repeat(43), '../../etc/passwd']) {
      expect(await service.jobs.openDownload(token)).toMatchObject({ ok: false, error: { detail: { expectation: 'download-link' } } });
    }
    expect(service.jobs.status('A'.repeat(22))).toMatchObject({ ok: false, error: { detail: { expectation: 'job-identifier' } } });
  });

  it('expires a download nobody fetched, at the retention deadline (FR-225, SEC-08)', async () => {
    service = testService();
    const { jobs } = service;
    const { job, downloadToken } = await submitted(jobs);
    await work(jobs);
    service.advance(30 * MINUTE);
    expect(await jobs.openDownload(downloadToken)).toMatchObject({ ok: false, error: { kind: 'InvalidInput' } });
    expect((await jobs.sweep()).purged).toBe(1);
    expect(jobFiles(service)).toEqual([]);
    expect(jobs.status(job.id)).toMatchObject({ ok: true, value: { status: 'expired' } });
  });
});

describe('refused uploads leave nothing, and cost nothing', () => {
  it('refuses an upload past the size cap at the byte it is crossed, stating the limit (FR-221)', async () => {
    service = testService({ maxUploadBytes: 100_000 });
    let read = 0;
    async function* endless(): AsyncGenerator<Uint8Array> {
      for (;;) {
        read += 10_000;
        yield new Uint8Array(10_000);
      }
    }
    const result = await service.jobs.submit({ operation: 'echo', client: CLIENT, content: endless() });
    expect(result).toEqual({ ok: false, error: { kind: 'FileTooLarge', detail: { limitBytes: 100_000, actualBytes: 110_000 } } });
    expect(read).toBe(110_000);
    expect(jobFiles(service)).toEqual([]);
  });

  it('refuses one whose declared size is past the cap without reading a byte', async () => {
    service = testService({ maxUploadBytes: 100_000 });
    let read = false;
    async function* content(): AsyncGenerator<Uint8Array> {
      read = true;
      yield new Uint8Array(1);
    }
    const result = await service.jobs.submit({ operation: 'echo', client: CLIENT, content: content(), declaredBytes: 26_000_000 });
    expect(result).toEqual({ ok: false, error: { kind: 'FileTooLarge', detail: { limitBytes: 100_000, actualBytes: 26_000_000 } } });
    expect(read).toBe(false);
  });

  it.each([
    ['binary noise', Buffer.from([0, 1, 2, 3, 0xff]), { kind: 'UnsupportedFormat', detail: { detected: 'unknown', accepted: [] } }],
    ['a bare archive, which is not a document', zip([{ name: 'a.txt', content: 'a' }]), { kind: 'UnsupportedFormat', detail: expect.objectContaining({ detected: 'zip' }) }],
    ['a zip bomb dressed as a Word document (SEC-04)', docx(Buffer.alloc(50_000_000)), { kind: 'UnsupportedFormat', detail: expect.objectContaining({ feature: 'expands-beyond-limit' }) }],
    ['a document declaring external entities (SEC-05)', docx('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><w:document>&e;</w:document>'), { kind: 'UnsupportedFormat', detail: expect.objectContaining({ feature: 'document-type-declaration' }) }],
    ['an empty upload', Buffer.alloc(0), { kind: 'InvalidInput', detail: { expectation: 'file-selection' } }],
  ])('refuses %s, by its content, and deletes it', async (_name, bytes, error) => {
    service = testService();
    expect(await service.jobs.submit({ operation: 'echo', client: CLIENT, content: pieces(bytes) })).toEqual({ ok: false, error });
    expect(jobFiles(service)).toEqual([]);
  });

  it('refuses an operation the server does not offer', async () => {
    service = testService();
    expect(await service.jobs.submit({ operation: 'nope', client: CLIENT, content: pieces(pdf()) })).toEqual({
      ok: false,
      error: { kind: 'InvalidInput', detail: { expectation: 'operation' } },
    });
  });

  it('gives back the quota a refused upload spent', async () => {
    service = testService({ conversionsPerIpPerDay: 1 });
    await service.jobs.submit({ operation: 'echo', client: CLIENT, content: pieces(Buffer.from([0, 1])) });
    expect((await service.jobs.submit({ operation: 'echo', client: CLIENT, content: pieces(pdf()) })).ok).toBe(true);
  });
});

describe('the per-address quota (FR-228, DC-09)', () => {
  it('refuses the conversion past the daily allowance, for that address only, until the next day', async () => {
    service = testService({ conversionsPerIpPerDay: 2 });
    const { jobs } = service;
    await submitted(jobs);
    await submitted(jobs);
    expect(await jobs.submit({ operation: 'echo', client: CLIENT, content: pieces(pdf()) })).toEqual({
      ok: false,
      error: { kind: 'QuotaExceeded', detail: { scope: 'anonymous-daily' } },
    });
    await submitted(jobs, pdf(), OTHER_CLIENT);
    service.advance(24 * 60 * MINUTE);
    await submitted(jobs);
  });

  it('reports the exhaustion as a free-tier limit, and nothing for a conversion it allowed (FR-715)', async () => {
    const events: AnalyticsEvent[] = [];
    service = testService({ conversionsPerIpPerDay: 1, analytics: (event) => events.push(event) });
    await submitted(service.jobs);
    expect(events).toEqual([]);
    await service.jobs.submit({ operation: 'echo', client: CLIENT, content: pieces(pdf()) });
    expect(events).toEqual([{ type: 'quota-exhausted', tier: 'free', scope: 'anonymous-daily' }]);
  });

  it('refuses exactly as before when the collector throws (FR-721)', async () => {
    service = testService({
      conversionsPerIpPerDay: 1,
      analytics: () => {
        throw new Error('analytics store is read-only');
      },
    });
    await submitted(service.jobs);
    expect(await service.jobs.submit({ operation: 'echo', client: CLIENT, content: pieces(pdf()) })).toEqual({
      ok: false,
      error: { kind: 'QuotaExceeded', detail: { scope: 'anonymous-daily' } },
    });
  });

  it('changes at runtime: a new limit holds from the next request, in every process, with no restart', async () => {
    service = testService({ conversionsPerIpPerDay: 1 });
    const elsewhere = service.another();
    await submitted(service.jobs);
    expect((await elsewhere.submit({ operation: 'echo', client: CLIENT, content: pieces(pdf()) })).ok).toBe(false);

    expect(service.jobs.setDailyQuota(3)).toEqual({ ok: true, value: 3 });
    expect(elsewhere.dailyQuota()).toBe(3);
    await submitted(elsewhere);
    await submitted(elsewhere);
    expect((await elsewhere.submit({ operation: 'echo', client: CLIENT, content: pieces(pdf()) })).ok).toBe(false);

    expect(service.jobs.setDailyQuota(undefined)).toEqual({ ok: true, value: 1 });
    expect(service.jobs.setDailyQuota(0)).toMatchObject({ ok: false });
  });

  it('never stores the address itself', async () => {
    service = testService();
    await submitted(service.jobs);
    service.jobs.close();
    for (const file of readdirSync(path.dirname(service.storeFile))) {
      expect(readFileSync(path.join(path.dirname(service.storeFile), file)).includes(Buffer.from('203.0.113.7'))).toBe(false); // config-exempt: asserting a documentation address is absent
    }
  });
});

describe('failures and deadlines', () => {
  it('records a job that overran its deadline as a timeout, and deletes its files (FR-223)', async () => {
    service = testService();
    const { job } = await submitted(service.jobs);
    await work(service.jobs, new FakeJobSandbox({ behaviour: 'hang', timeoutMs: 50 }));
    expect(service.jobs.status(job.id)).toEqual({
      ok: true,
      value: { id: job.id, status: 'failed', error: { kind: 'Timeout', detail: { limitMs: 50 } } },
    });
    expect(jobFiles(service)).toEqual([]);
  });

  it('fails a job whose program wrote no output', async () => {
    service = testService();
    const { job } = await submitted(service.jobs);
    await work(service.jobs, new FakeJobSandbox({ behaviour: 'no-output' }));
    expect(service.jobs.status(job.id)).toMatchObject({ ok: true, value: { status: 'failed', error: { kind: 'EngineFailure' } } });
  });
});

describe('the sweep (FR-226): independent of how, or whether, a job ended', () => {
  it('fails and clears a job whose worker died holding it, without that worker', async () => {
    service = testService();
    const { job, downloadToken } = await submitted(service.jobs);
    expect(service.jobs.claim('worker-that-dies')?.id).toBe(job.id);
    service.advance(149 * SECOND);
    expect((await service.jobs.sweep()).abandoned).toBe(0);
    service.advance(2 * SECOND);
    expect(await service.another().sweep()).toMatchObject({ abandoned: 1, purged: 1 });
    expect(jobFiles(service)).toEqual([]);
    expect(service.jobs.status(job.id)).toMatchObject({ ok: true, value: { status: 'failed', error: { kind: 'Internal' } } });
    expect(await service.jobs.complete(job.id, 'worker-that-dies')).toBe(false);
    expect((await service.jobs.openDownload(downloadToken)).ok).toBe(false);
  });

  it('clears a job no worker ever claimed', async () => {
    service = testService();
    const { job } = await submitted(service.jobs);
    service.advance(32 * MINUTE + 31 * SECOND);
    expect((await service.jobs.sweep()).purged).toBe(1);
    expect(jobFiles(service)).toEqual([]);
    expect(service.jobs.status(job.id)).toMatchObject({ ok: true, value: { status: 'expired' } });
    expect(service.jobs.claim('worker-a')).toBeUndefined();
  });

  it('clears files no record accounts for — a process killed between writing and recording', async () => {
    service = testService();
    const orphan = path.join(service.settings.workDir, 'jobs', 'left-by-a-crash');
    mkdirSync(orphan, { recursive: true });
    writeFileSync(path.join(orphan, 'input'), 'content');
    expect((await service.jobs.sweep()).orphans).toBe(1);
    expect(existsSync(orphan)).toBe(false);
  });

  it('leaves a job that is still within its deadlines alone', async () => {
    service = testService();
    await submitted(service.jobs);
    await submitted(service.jobs);
    await work(service.jobs);
    expect(await service.jobs.sweep()).toEqual({ abandoned: 0, purged: 0, orphans: 0, sandboxes: 0 });
    expect(jobFiles(service)).toHaveLength(2);
  });
});

describe('claiming (DC-07)', () => {
  it('never gives one job to two services over the same store', async () => {
    service = testService();
    const ids = new Set<string>();
    for (let index = 0; index < 20; index += 1) ids.add((await submitted(service.jobs)).job.id);
    const services = [service.jobs, service.another(), service.another()];
    const claimed: string[] = [];
    for (let round = 0; round < 10; round += 1) {
      for (const each of services) {
        const job = each.claim(`worker-${round}`);
        if (job !== undefined) claimed.push(job.id);
      }
    }
    expect(claimed).toHaveLength(20);
    expect(new Set(claimed)).toEqual(ids);
  });
});

describe('progress (FR-208)', () => {
  it('shows a running job\u2019s page count in its status, and drops it once the job has ended', async () => {
    service = testService();
    const { jobs } = service;
    const { job } = await submitted(jobs);
    const claimed = jobs.claim('worker-a');
    if (claimed === undefined) throw new Error('nothing to claim');
    expect(jobs.status(job.id)).toEqual({ ok: true, value: { id: job.id, status: 'running' } });
    expect(jobs.progress(job.id, 'worker-a', { done: 2, total: 5 })).toBe(true);
    expect(jobs.status(job.id)).toEqual({ ok: true, value: { id: job.id, status: 'running', progress: { unit: 'page', done: 2, total: 5 } } });
    await jobs.fail(job.id, 'worker-a', { kind: 'Internal', detail: {} });
    const ended = jobs.status(job.id);
    expect(ended).toMatchObject({ ok: true, value: { status: 'failed' } });
    expect(ended.ok ? ended.value.progress : 'no status').toBeUndefined();
    expect(jobs.progress(job.id, 'worker-a', { done: 3, total: 5 })).toBe(false);
  });

  it('takes a count only from the worker holding the job', async () => {
    service = testService();
    const { job } = await submitted(service.jobs);
    service.jobs.claim('worker-a');
    expect(service.jobs.progress(job.id, 'worker-b', { done: 1, total: 5 })).toBe(false);
    expect(service.jobs.status(job.id)).toEqual({ ok: true, value: { id: job.id, status: 'running' } });
  });

  it.each([
    ['more pages done than there are', { done: 6, total: 5 }],
    ['no pages', { done: 0, total: 0 }],
    ['a negative count', { done: -1, total: 5 }],
    ['a fraction', { done: 1.5, total: 5 }],
  ])('refuses a count that cannot be true: %s', async (_, progress) => {
    service = testService();
    const { job } = await submitted(service.jobs);
    service.jobs.claim('worker-a');
    expect(service.jobs.progress(job.id, 'worker-a', progress)).toBe(false);
    expect(service.jobs.status(job.id)).toEqual({ ok: true, value: { id: job.id, status: 'running' } });
  });

  it('adds the progress columns to a store an earlier version created, and keeps its jobs', async () => {
    service = testService();
    const { job } = await submitted(service.jobs);
    service.jobs.close();
    // Take the columns away, as a file written before they existed would be.
    const old = new DatabaseSync(service.storeFile);
    old.exec('alter table jobs drop column progress_done');
    old.exec('alter table jobs drop column progress_total');
    old.close();
    const reopened = service.another();
    expect(reopened.status(job.id)).toMatchObject({ ok: true, value: { status: 'queued' } });
    reopened.claim('worker-a');
    expect(reopened.progress(job.id, 'worker-a', { done: 1, total: 2 })).toBe(true);
    expect(reopened.status(job.id)).toMatchObject({ ok: true, value: { progress: { unit: 'page', done: 1, total: 2 } } });
  });
});
