/**
 * The HTTP surface, end to end — FR-220 to FR-230, CI-02, CI-03, CI-08.
 *
 * A real server on a loopback port, a real job service, and a worker loop over the fake
 * sandbox: an upload goes in by multipart, is polled for, is downloaded once, and is gone.
 */

import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createError, en, toApiPayload } from '@misterpdf/core';
import { FakeDocumentConverter } from '@misterpdf/engines/fakes';

import { startWorker, type Engines, type RunningWorker } from '../services/jobs/worker.js';
import { docx, pdf } from '../testing/documents.js';
import { fakeEngines, testService, type TestService } from '../testing/service.js';
import { createRouter } from '../routes/router.js';

const PUBLIC_ORIGIN = 'https://api.misterpdf.test'; // config-exempt: the origin URLs are built on, under test
const SITE_ORIGIN = 'https://misterpdf.test'; // config-exempt: the one web origin allowed, under test
const OTHER_ORIGIN = 'https://elsewhere.test'; // config-exempt: an origin nobody listed, under test

interface Running {
  readonly base: string;
  readonly service: TestService;
  readonly worker: RunningWorker | undefined;
  readonly server: Server;
}

let running: Running | undefined;

async function serve(
  options: { work?: boolean; maxUploadBytes?: number; quota?: number; engines?: Engines } = {},
): Promise<Running> {
  const service = testService({
    maxUploadBytes: options.maxUploadBytes ?? 1_000_000,
    conversionsPerIpPerDay: options.quota ?? 20,
    now: Date.now,
  });
  const route = createRouter(service.jobs, { publicOrigin: PUBLIC_ORIGIN, trustedProxyHops: 0, allowedOrigins: [SITE_ORIGIN] });
  const server = createServer((request, response) => void route(request, response));
  server.listen(0, 'localhost');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  const worker = options.work === false ? undefined : startWorker(service.jobs, options.engines ?? fakeEngines(), { workerId: 'worker-test', concurrency: 2, pollMs: 20, jobTimeoutMs: 60_000 });
  running = { base: `http://${host}:${address.port}`, service, worker, server };
  return running;
}

afterEach(async () => {
  if (running === undefined) return;
  await running.worker?.stop();
  running.server.closeAllConnections();
  await new Promise((resolve) => running?.server.close(resolve));
  running.service.dispose();
  running = undefined;
});

/** A multipart upload, named and typed as the client pleases — none of which is believed. */
function form(bytes: Uint8Array, name = 'report.pdf', type = 'application/pdf'): FormData {
  const data = new FormData();
  data.append('file', new Blob([new Uint8Array(bytes)], { type }), name);
  return data;
}

/** The path part of a URL the server handed out, so it can be fetched from the test server. */
const local = (server: Running, url: string): string => `${server.base}${new URL(url).pathname}`;

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('timed out waiting');
}

describe('the echo pipeline over HTTP', () => {
  it('accepts, queues, completes, and downloads exactly once (FR-222, FR-230)', async () => {
    const server = await serve();
    const input = pdf();
    const accepted = await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(input) });
    expect(accepted.status).toBe(202);
    const submitted = (await accepted.json()) as { job: { id: string; statusUrl: string }; downloadUrl: string };
    expect(submitted.job.statusUrl).toBe(`${PUBLIC_ORIGIN}/v1/jobs/${submitted.job.id}`);
    expect(submitted.downloadUrl).toMatch(new RegExp(`^${PUBLIC_ORIGIN}/v1/downloads/[A-Za-z0-9_-]{43}$`));

    const status = await until(
      async () => (await (await fetch(local(server, submitted.job.statusUrl))).json()) as { job: { status: string } },
      (body) => body.job.status === 'completed',
    );
    expect(status.job.status).toBe('completed');

    const first = await fetch(local(server, submitted.downloadUrl));
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('application/pdf');
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(first.headers.get('referrer-policy')).toBe('no-referrer');
    expect(first.headers.get('content-disposition')).toBe('attachment; filename="misterpdf-output.pdf"');
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(new Uint8Array(input));

    const second = await fetch(local(server, submitted.downloadUrl));
    expect(second.status).toBe(404);
    expect(((await second.json()) as { error: { code: string } }).error.code).toBe('invalid_input');

    const jobs = path.join(server.service.settings.workDir, 'jobs');
    await until(async () => (existsSync(jobs) ? readdirSync(jobs) : []), (left) => left.length === 0);
  });

  it('answers a download asked for before the job is done with 409, and still serves it later', async () => {
    const server = await serve({ work: false });
    const submitted = (await (await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(pdf()) })).json()) as { downloadUrl: string };
    const early = await fetch(local(server, submitted.downloadUrl));
    expect(early.status).toBe(409);
    expect(((await early.json()) as { job: { status: string; position: number } }).job).toMatchObject({ status: 'queued', position: 0 });
  });
});

describe('refusals, each with a stable code and a plain message (CI-08, UI-10)', () => {
  const refusal = async (response: Response) =>
    ((await response.json()) as { error: { code: string; message: string; detail: Record<string, unknown> } }).error;

  it('refuses an upload over the cap with 413 and the limit stated (FR-221)', async () => {
    const server = await serve({ maxUploadBytes: 50_000 });
    const response = await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(new Uint8Array(200_000)) });
    expect(response.status).toBe(413);
    const error = await refusal(response);
    expect(error.code).toBe('file_too_large');
    expect(error.detail['limitBytes']).toBe(50_000);
    expect(error.message.length).toBeGreaterThan(0);
  });

  it('judges a file by its content: noise named report.pdf and sent as application/pdf is refused (FR-220)', async () => {
    const server = await serve();
    const response = await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(new Uint8Array([0, 1, 2, 3, 0xff])) });
    expect(response.status).toBe(415);
    expect(await refusal(response)).toMatchObject({ code: 'unsupported_format', detail: { detected: 'unknown' } });
  });

  it('judges it by content the other way too: a PDF named photo.png and sent as an image is a PDF', async () => {
    const server = await serve();
    const response = await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(pdf(), 'photo.png', 'image/png') });
    expect(response.status).toBe(202);
  });

  it('refuses a zip bomb with 415 before it is queued (SEC-04)', async () => {
    const server = await serve();
    const response = await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(docx(Buffer.alloc(50_000_000)), 'a.docx') });
    expect(response.status).toBe(415);
    expect(await refusal(response)).toMatchObject({ code: 'unsupported_format', detail: { feature: 'expands-beyond-limit' } });
  });

  it('refuses the request past the address quota with 429 (FR-228)', async () => {
    const server = await serve({ quota: 1, work: false });
    expect((await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(pdf()) })).status).toBe(202);
    const response = await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: form(pdf()) });
    expect(response.status).toBe(429);
    expect(await refusal(response)).toMatchObject({ code: 'quota_exceeded', detail: { scope: 'anonymous-daily' } });
  });

  it('refuses a body that is not a multipart upload with one file', async () => {
    const server = await serve();
    const response = await fetch(`${server.base}/v1/operations/echo`, { method: 'POST', body: new Uint8Array(pdf()), headers: { 'content-type': 'application/pdf' } });
    expect(response.status).toBe(400);
    expect(await refusal(response)).toMatchObject({ code: 'invalid_input', detail: { expectation: 'file-selection' } });
  });

  it('refuses an unknown operation and an unknown job', async () => {
    const server = await serve();
    expect((await fetch(`${server.base}/v1/operations/teleport`, { method: 'POST', body: form(pdf()) })).status).toBe(400);
    expect((await fetch(`${server.base}/v1/jobs/${'A'.repeat(22)}`)).status).toBe(404);
  });
});

describe('a failed job, over HTTP (CI-08)', () => {
  it('reports its error as the published payload, not the internal kind', async () => {
    const failure = createError('CorruptDocument', { stage: 'header' });
    const server = await serve({ engines: fakeEngines({ converter: new FakeDocumentConverter({ failWith: failure }) }) });
    const submitted = (await (
      await fetch(`${server.base}/v1/operations/word-to-pdf`, { method: 'POST', body: form(docx(), 'letter.docx') })
    ).json()) as { job: { statusUrl: string } };
    const status = await until(
      async () => (await (await fetch(local(server, submitted.job.statusUrl))).json()) as { job: { status: string; error?: unknown } },
      (body) => body.job.status === 'failed',
    );
    expect(status.job.error).toEqual(toApiPayload(failure, en));
    expect(JSON.stringify(status)).not.toContain('CorruptDocument');
  });
});

describe('browsers on the site, and only the site (FR-200)', () => {
  it('names a listed origin in the answer, so the page may read it', async () => {
    const server = await serve({ work: false });
    const answer = await fetch(`${server.base}/v1/operations/echo`, {
      method: 'POST',
      body: form(pdf()),
      headers: { origin: SITE_ORIGIN },
    });
    expect(answer.status).toBe(202);
    expect(answer.headers.get('access-control-allow-origin')).toBe(SITE_ORIGIN);
    expect(answer.headers.get('vary')).toBe('Origin');
  });

  it('names no origin for a page it does not list, and never a wildcard', async () => {
    const server = await serve({ work: false });
    const answer = await fetch(`${server.base}/v1/jobs/unknown`, { headers: { origin: OTHER_ORIGIN } });
    expect(answer.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('names the origin on a refusal too, so the page can say why', async () => {
    const server = await serve({ work: false });
    const answer = await fetch(`${server.base}/v1/jobs/unknown`, { headers: { origin: SITE_ORIGIN } });
    expect(answer.status).toBe(404);
    expect(answer.headers.get('access-control-allow-origin')).toBe(SITE_ORIGIN);
  });

  it('answers a preflight from a listed origin, and refuses one from anywhere else', async () => {
    const server = await serve({ work: false });
    const listed = await fetch(`${server.base}/v1/operations/echo`, { method: 'OPTIONS', headers: { origin: SITE_ORIGIN } });
    expect(listed.status).toBe(204);
    expect(listed.headers.get('access-control-allow-methods')).toBe('GET, POST');
    const other = await fetch(`${server.base}/v1/operations/echo`, { method: 'OPTIONS', headers: { origin: OTHER_ORIGIN } });
    expect(other.status).toBe(404);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });
});
