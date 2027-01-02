/**
 * A server-tier run, against a scripted server — FR-200, FR-222, FR-224, FR-230, UI-10.
 *
 * The success path once, and then the failures, which are the reason the lifecycle takes
 * its `fetch` as a parameter: an upload the server refuses, a job that fails, a connection
 * that drops for a poll and comes back, one that does not come back, a job that never
 * finishes, an answer naming another host, and a visitor who presses cancel.
 */

import { asFileName, createError, en, toApiPayload, toolUiStringId, type ToolError } from '@misterpdf/core';
import { describe, expect, it } from 'vitest';

import { jobPagesText, jobStageText } from './JobProgress.js';
import { runServerJob, type JobFetch, type JobResponse, type JobStage, type ServerJobRequest } from './job.js';
import { outputNameFor } from './useServerJob.js';

const API = 'https://api.misterpdf.test'; // config-exempt: the API origin, under test
const STATUS = `${API}/v1/jobs/job-1`;
const DOWNLOAD = `${API}/v1/downloads/token-1`;
const PDF = new TextEncoder().encode('%PDF-1.7 converted');

interface Call {
  readonly method: string;
  readonly url: string;
  readonly body?: FormData | string;
  readonly headers?: Readonly<Record<string, string>>;
}

const reply = (status: number, body: unknown = {}): JobResponse => ({
  status,
  json: () => Promise.resolve(body),
  arrayBuffer: () => Promise.resolve(PDF.slice().buffer),
});

const job = (status: string, extra: Record<string, unknown> = {}) => reply(200, { job: { id: 'job-1', status, statusUrl: STATUS, ...extra } });
const ACCEPTED = reply(202, { job: { id: 'job-1', status: 'queued', position: 0, statusUrl: STATUS }, downloadUrl: DOWNLOAD });
const offline = (): never => {
  throw new TypeError('Failed to fetch');
};

/** A server that answers from a script: the upload, then each poll in turn, then the download. */
function server(polls: readonly (JobResponse | 'offline')[], upload: JobResponse = ACCEPTED, download: JobResponse = reply(200)) {
  const calls: Call[] = [];
  let poll = 0;
  const fetch: JobFetch = (url, init) => {
    calls.push({
      method: init.method,
      url,
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(init.headers === undefined ? {} : { headers: init.headers }),
    });
    if (init.signal.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'));
    if (init.method === 'POST') return Promise.resolve(upload);
    if (url === DOWNLOAD) return Promise.resolve(download);
    const next = polls[Math.min(poll, polls.length - 1)];
    poll += 1;
    if (next === undefined || next === 'offline') return Promise.resolve().then(offline);
    return Promise.resolve(next);
  };
  return { fetch, calls };
}

function run(fetch: JobFetch, overrides: Partial<ServerJobRequest> = {}) {
  const stages: JobStage[] = [];
  let clock = 0;
  const outcome = runServerJob({
    fetch,
    apiOrigin: API,
    operation: 'word-to-pdf',
    input: { kind: 'file', file: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])]) },
    pollIntervalMs: 1_000,
    waitMs: 300_000,
    signal: new AbortController().signal,
    onStage: (stage) => stages.push(stage),
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    ...overrides,
  });
  return { outcome, stages };
}

const refusal = (error: ToolError, status: number) => reply(status, { error: toApiPayload(error, en) });

describe('runServerJob', () => {
  it('uploads, waits through the queue, and collects the result once', async () => {
    const { fetch, calls } = server([job('queued', { position: 2 }), job('running'), job('completed')]);
    const { outcome, stages } = run(fetch);
    const result = await outcome;
    expect(result).toEqual({ status: 'completed', bytes: PDF });
    expect(stages).toEqual([
      { stage: 'upload' },
      { stage: 'queued', position: 2 },
      { stage: 'convert' },
      { stage: 'download' },
    ]);
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${API}/v1/operations/word-to-pdf`,
      `GET ${STATUS}`,
      `GET ${STATUS}`,
      `GET ${STATUS}`,
      `GET ${DOWNLOAD}`,
    ]);
  });

  it('passes on the page count a running job reports, page by page (FR-208)', async () => {
    const counted = (done: number) => job('running', { progress: { unit: 'page', done, total: 3 } });
    const { fetch } = server([job('running'), counted(1), counted(2), counted(3), job('completed')]);
    const { outcome, stages } = run(fetch, { operation: 'ocr-pdf' });
    expect((await outcome).status).toBe('completed');
    expect(stages.filter((stage) => stage.stage === 'convert')).toEqual([
      { stage: 'convert' },
      { stage: 'convert', pages: { done: 1, total: 3 } },
      { stage: 'convert', pages: { done: 2, total: 3 } },
      { stage: 'convert', pages: { done: 3, total: 3 } },
    ]);
  });

  it.each([
    ['a unit it does not know', { unit: 'sheet', done: 1, total: 3 }],
    ['more pages done than there are', { unit: 'page', done: 4, total: 3 }],
    ['no pages at all', { unit: 'page', done: 0, total: 0 }],
    ['a count that is not a whole number', { unit: 'page', done: 1.5, total: 3 }],
    ['a count that is not a number', { unit: 'page', done: '1', total: 3 }],
  ])('shows the stage without a count for %s, rather than one that cannot be true', async (_, progress) => {
    const { fetch } = server([job('running', { progress }), job('completed')]);
    const { outcome, stages } = run(fetch);
    expect((await outcome).status).toBe('completed');
    expect(stages.filter((stage) => stage.stage === 'convert')).toEqual([{ stage: 'convert' }]);
  });

  it('sends the file under a placeholder name, never the visitor\u2019s own (INV-6)', async () => {
    const { fetch, calls } = server([job('completed')]);
    await run(fetch).outcome;
    const body = calls[0]?.body;
    if (!(body instanceof FormData)) throw new Error('not a form');
    const part = body.get('file');
    expect(part).toBeInstanceOf(Blob);
    expect((part as File).name).toBe('upload');
    expect([...body.keys()]).toEqual(['file']);
  });

  it('sends an address as the JSON body the API reads, and nothing but the address (FR-207)', async () => {
    const { fetch, calls } = server([job('completed')]);
    const { outcome } = run(fetch, { operation: 'html-to-pdf', input: { kind: 'address', url: 'https://public.example/report' } }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect((await outcome).status).toBe('completed');
    expect(calls[0]).toEqual({
      method: 'POST',
      url: `${API}/v1/operations/html-to-pdf`,
      body: JSON.stringify({ url: 'https://public.example/report' }), // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      headers: { 'content-type': 'application/json' },
    });
  });

  it('reports the server\u2019s refusal of the upload as the kind it sent', async () => {
    const tooLarge = createError('FileTooLarge', { limitBytes: 25_000_000, actualBytes: 30_000_000 });
    const { fetch, calls } = server([], refusal(tooLarge, 413));
    expect(await run(fetch).outcome).toEqual({ status: 'failed', error: tooLarge });
    expect(calls).toHaveLength(1);
  });

  it('reports the server\u2019s verdict on the format (FR-220)', async () => {
    const wrong = createError('UnsupportedFormat', { detected: 'xlsx', accepted: ['docx', 'doc', 'odt', 'rtf', 'txt'] });
    const { fetch } = server([], refusal(wrong, 415));
    expect(await run(fetch).outcome).toEqual({ status: 'failed', error: wrong });
  });

  it('reports a failed job with the error the job recorded', async () => {
    const corrupt = createError('CorruptDocument', { stage: 'header' });
    const { fetch, calls } = server([job('failed', { error: toApiPayload(corrupt, en) })]);
    expect(await run(fetch).outcome).toEqual({ status: 'failed', error: corrupt });
    expect(calls.some((call) => call.url === DOWNLOAD)).toBe(false);
  });

  it('says the upload failed when the network did (UI-10)', async () => {
    const fetch: JobFetch = () => Promise.resolve().then(offline);
    expect(await run(fetch).outcome).toEqual({
      status: 'failed',
      error: createError('NetworkFailure', { phase: 'upload' }),
    });
  });

  it('rides out a connection that drops for a poll or two', async () => {
    const { fetch } = server(['offline', 'offline', job('running'), job('completed')]);
    expect((await run(fetch).outcome).status).toBe('completed');
  });

  it('gives up on a connection that stays gone', async () => {
    const { fetch } = server(['offline']);
    expect(await run(fetch).outcome).toEqual({
      status: 'failed',
      error: createError('NetworkFailure', { phase: 'status-poll' }),
    });
  });

  it('stops waiting at its deadline, and says how long it waited', async () => {
    const { fetch } = server([job('queued', { position: 40 })]);
    expect(await run(fetch, { waitMs: 10_000 }).outcome).toEqual({
      status: 'failed',
      error: createError('Timeout', { limitMs: 10_000 }),
    });
  });

  it('follows no URL off the API\u2019s own origin (FR-230)', async () => {
    const elsewhere = reply(202, {
      job: { id: 'job-1', status: 'queued', statusUrl: STATUS },
      downloadUrl: 'https://attacker.test/v1/downloads/token-1', // config-exempt: a host the client must refuse, under test
    });
    const { fetch, calls } = server([job('completed')], elsewhere);
    expect(await run(fetch).outcome).toEqual({ status: 'failed', error: createError('Internal', {}) });
    expect(calls).toHaveLength(1);
  });

  it('treats a job it did not collect, gone from the server, as a failure rather than a wait', async () => {
    const { fetch } = server([job('expired')]);
    expect(await run(fetch).outcome).toEqual({ status: 'failed', error: createError('Internal', {}) });
  });

  it('reads an answer in a shape it does not know as Internal, never as a crash', async () => {
    const { fetch } = server([], reply(500, 'not json at all'));
    expect(await run(fetch).outcome).toEqual({ status: 'failed', error: createError('Internal', {}) });
  });

  it('stops when the visitor cancels, and reports it as a cancel rather than a failure', async () => {
    const abort = new AbortController();
    const { fetch, calls } = server([job('queued', { position: 3 })]);
    let polls = 0;
    const { outcome } = run(fetch, {
      signal: abort.signal,
      sleep: () => {
        polls += 1;
        if (polls === 2) abort.abort();
        return Promise.resolve();
      },
    });
    expect(await outcome).toEqual({ status: 'aborted' });
    expect(calls.filter((call) => call.url === DOWNLOAD)).toEqual([]);
  });

  it('is aborted, not a network failure, when the cancel lands mid-request', async () => {
    const abort = new AbortController();
    const fetch: JobFetch = () => {
      abort.abort();
      return Promise.reject(new DOMException('aborted', 'AbortError'));
    };
    expect(await run(fetch, { signal: abort.signal }).outcome).toEqual({ status: 'aborted' });
  });
});

describe('what the visitor reads and what they save', () => {
  it('says how many files are ahead, in words that are true for zero and one', () => {
    expect(jobStageText('word-to-pdf', { stage: 'queued', position: 0 })).toEqual({ id: 'job.stage.queued.none' });
    expect(jobStageText('word-to-pdf', { stage: 'queued', position: 1 })).toEqual({ id: 'job.stage.queued.one' });
    expect(jobStageText('word-to-pdf', { stage: 'queued', position: 4 })).toEqual({
      id: 'job.stage.queued.other',
      params: { position: 4 },
    });
  });

  it('names the conversion in the tool\u2019s own words', () => {
    expect(jobStageText('excel-to-pdf', { stage: 'convert' }).id).toBe(
      toolUiStringId('excel-to-pdf', 'progress.stage.process'),
    );
  });

  it('says how many pages are done while the server counts them, and nothing while it does not', () => {
    expect(jobPagesText({ stage: 'convert', pages: { done: 2, total: 9 } })).toEqual({ id: 'job.stage.pages', params: { completed: 2, total: 9 } });
    expect(jobPagesText({ stage: 'convert' })).toBeUndefined();
    expect(jobPagesText({ stage: 'queued', position: 1 })).toBeUndefined();
    expect(en['job.stage.pages']).toContain('{completed}');
  });

  it('names the PDF after the document, with the right extension taken off', () => {
    const accepted = ['docx', 'doc', 'odt', 'rtf', 'txt'] as const;
    expect(outputNameFor(asFileName('Quarterly Report.DOCX'), accepted, 'pdf')).toBe('Quarterly Report.pdf');
    expect(outputNameFor(asFileName('notes.txt'), accepted, 'pdf')).toBe('notes.pdf');
    expect(outputNameFor(asFileName('letter'), accepted, 'pdf')).toBe('letter.pdf');
  });
});
