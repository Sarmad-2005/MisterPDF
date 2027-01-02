/**
 * The server tier's HTTP surface — CI-02, CI-06, FR-222, FR-230.
 *
 *   POST /v1/operations/:operation   a multipart upload with one part named `file`, or for an
 *                                    operation that renders one, `{"url": ...}` as JSON;
 *                                    202 with the job, its status URL and its download URL
 *   GET  /v1/jobs/:id                the job's status (CI-04), with its queue position
 *   GET  /v1/downloads/:token        the output, once; then 404 for ever
 *   POST /v1/analytics/events        a batch of analytics events from the site (FR-700); 204
 *
 * Handlers validate, delegate and answer (INV-3). The upload is streamed to the job service
 * as it arrives (CI-03), so the size cap is enforced at the byte it is crossed.
 */

import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { ANALYTICS_INGEST_PATH, createError, en, mediaTypeFor, toApiPayload } from '@misterpdf/core';

import { addressIn, isAddressBody } from './address.js';
import type { AnalyticsPort, AnalyticsRouteSettings } from './analytics-port.js';
import { chunksOf } from './body.js';
import { clientUnit } from './client-address.js';
import type { JobsPort, JobView } from './jobs-port.js';
import { boundaryOf, filePart, MalformedUpload } from './multipart.js';
import { json, refusal, SECURITY_HEADERS } from './respond.js';

export interface RouterSettings {
  /** Origin the URLs handed to clients are built on (`API_PUBLIC_ORIGIN`). */
  readonly publicOrigin: string;
  readonly trustedProxyHops: number;
  /**
   * Web origins whose pages may read the answers (`API_ALLOWED_ORIGINS`, FR-200).
   *
   * The site and the API are different origins, so a browser withholds every response from
   * the page unless it names the page's origin. Only listed origins are named — never `*`,
   * because a download link is a credential and a wildcard would let any page that learned
   * one read the file it fetches. Programmatic callers send no `Origin` and are unaffected.
   */
  readonly allowedOrigins: readonly string[];
}

const SUBMIT = /^\/v1\/operations\/([a-z0-9-]{1,64})$/;
const STATUS = /^\/v1\/jobs\/([^/]{1,128})$/;
const DOWNLOAD = /^\/v1\/downloads\/([^/]{1,128})$/;

/** A name for the downloaded file built from nothing the user sent (INV-6). */
const OUTPUT_NAME = 'misterpdf-output'; // config-exempt: a fixed download file name, not a tunable

const notFound = (response: ServerResponse): void => json(response, 404, {});

/**
 * Answer a request whose body was not read to the end. The connection is closed after the
 * answer rather than reused, and the rest of the body drained so the client can read it.
 */
function closeAfter(request: IncomingMessage, response: ServerResponse): void {
  response.setHeader('connection', 'close');
  response.once('finish', () => request.resume());
}

const MS_PER_SECOND = 1_000; // config-exempt: unit conversion, not a tunable limit

/** How long a browser may remember a preflight answer. */
const PREFLIGHT_MAX_AGE_SECONDS = '600'; // config-exempt: a cache hint for the preflight, not a limit

/**
 * The analytics half of the surface, when the server has one. Absent, the path is a 404
 * like any other, which is what a deployment without analytics should answer.
 */
export interface AnalyticsRoute {
  readonly port: AnalyticsPort;
  readonly settings: AnalyticsRouteSettings;
}

export function createRouter(jobs: JobsPort, settings: RouterSettings, analytics?: AnalyticsRoute) {
  const statusUrl = (id: string): string => `${settings.publicOrigin}/v1/jobs/${id}`;
  // A failed job's error is the same payload every refusal is (CI-08): a stable code, the
  // message, whether to retry and the detail — never the taxonomy's internal kind name, which
  // is not a published code and may change.
  const jobBody = ({ error, ...job }: JobView) => ({
    job: { ...job, statusUrl: statusUrl(job.id), ...(error === undefined ? {} : { error: toApiPayload(error, en) }) },
  });

  /** Name the page's origin in the answer, if it is one the operator listed. */
  function allowOrigin(request: IncomingMessage, response: ServerResponse): boolean {
    const origin = request.headers.origin;
    if (origin === undefined || !settings.allowedOrigins.includes(origin)) return false;
    response.setHeader('access-control-allow-origin', origin);
    response.setHeader('vary', 'Origin');
    return true;
  }

  async function submit(request: IncomingMessage, response: ServerResponse, operation: string): Promise<void> {
    closeAfter(request, response);
    const contentType = request.headers['content-type'];
    const addressed = isAddressBody(contentType);
    const boundary = addressed ? undefined : boundaryOf(contentType);
    if (!addressed && boundary === undefined) {
      refusal(response, createError('InvalidInput', { expectation: 'file-selection' }));
      return;
    }
    const client = clientUnit(request.socket.remoteAddress, request.headers['x-forwarded-for']?.toString(), settings.trustedProxyHops);
    if (client === undefined) {
      refusal(response, createError('Internal', {}));
      return;
    }
    let result: Awaited<ReturnType<JobsPort['submit']>>;
    if (addressed) {
      const address = await addressIn(chunksOf(request));
      if (address === undefined) {
        refusal(response, createError('InvalidInput', { expectation: 'web-address' }));
        return;
      }
      result = await jobs.submit({ operation, client, address });
    } else {
      const length = Number(request.headers['content-length']);
      result = await jobs.submit({
        operation,
        client,
        content: filePart(chunksOf(request), boundary ?? ''),
        ...(Number.isSafeInteger(length) && length > 0 ? { declaredBytes: length } : {}),
      });
    }
    if (!result.ok) {
      refusal(response, result.error);
      return;
    }
    json(response, 202, {
      ...jobBody(result.value.job),
      downloadUrl: `${settings.publicOrigin}/v1/downloads/${result.value.downloadToken}`,
    });
  }

  /**
   * A batch of analytics events — FR-700 to FR-707, FR-720, FR-721.
   *
   * Only from a page on one of the operator's own origins: a browser always sends `Origin`
   * on a POST, and a batch without one, or from elsewhere, is not from the site. That is a
   * filter on noise, not a security boundary — anybody can forge the header — and it does
   * not need to be one, because the decoder accepts nothing that is not exactly an event.
   *
   * Each client is held to a number of batches a minute, checked before a byte of the body
   * is read, so a flood costs a lookup per request rather than a parse and a write. The
   * client is counted by the same unit as the conversion quota (`clientUnit`), and the
   * service holds it in memory only. A refused batch is lost — the collector does not retry —
   * which is the right outcome for a measurement: a visitor behind a carrier's shared address
   * loses a batch, and never a run (FR-721).
   *
   * Nothing about the request is kept: not the address, not the user agent, not the time
   * beyond the day. The body is read up to the configured ceiling and then refused unread.
   * The answer is empty whatever happens, because the collector never reads it (it sends
   * with `mode: 'no-cors'`) and there is nothing a page could do with one.
   */
  async function ingestAnalytics(request: IncomingMessage, response: ServerResponse, route: AnalyticsRoute, allowed: boolean): Promise<void> {
    closeAfter(request, response);
    if (!allowed) return json(response, 403, {});
    const client = clientUnit(request.socket.remoteAddress, request.headers['x-forwarded-for']?.toString(), settings.trustedProxyHops);
    // No address to count is no way to bound the sender; a browser always has one.
    if (client === undefined) return json(response, 403, {});
    const admission = route.port.admit(client);
    if (!admission.admitted) {
      response.setHeader('retry-after', String(Math.max(1, Math.ceil(admission.retryAfterMs / MS_PER_SECOND))));
      return json(response, 429, {});
    }
    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of chunksOf(request)) {
      received += chunk.length;
      if (received > route.settings.maxBodyBytes) return json(response, 413, {});
      chunks.push(chunk);
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return json(response, 400, {});
    }
    const result = route.port.ingest(body);
    if (result === undefined) return json(response, 400, {});
    response.writeHead(204, SECURITY_HEADERS);
    response.end();
  }

  function status(response: ServerResponse, id: string): void {
    const result = jobs.status(id);
    if (!result.ok) refusal(response, result.error);
    else json(response, 200, jobBody(result.value));
  }

  async function download(response: ServerResponse, token: string): Promise<void> {
    const result = await jobs.openDownload(token);
    if (!result.ok) {
      refusal(response, result.error);
      return;
    }
    if (result.value.kind === 'pending') {
      json(response, 409, jobBody(result.value.job));
      return;
    }
    const { file, bytes, format, release } = result.value;
    // FR-225: deleted immediately after the download — and also if it was cut short, since
    // the token is spent either way and nothing else can ever fetch the file.
    response.once('close', () => void release());
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      'content-type': mediaTypeFor(format),
      'content-length': bytes,
      'content-disposition': `attachment; filename="${OUTPUT_NAME}.${format}"`,
    });
    const stream = createReadStream(file);
    stream.once('error', () => response.destroy());
    stream.pipe(response);
  }

  return async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? '/', 'http://request.invalid'); // config-exempt: a base for parsing the path only, never fetched
      const path = url.pathname;
      const allowed = allowOrigin(request, response);
      if (request.method === 'OPTIONS') {
        // A preflight. An upload with a form body needs none, but a page that adds a header
        // would, and answering it is cheaper than a refusal nobody can read.
        if (!allowed) return notFound(response);
        response.writeHead(204, {
          ...SECURITY_HEADERS,
          'access-control-allow-methods': 'GET, POST',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': PREFLIGHT_MAX_AGE_SECONDS,
        });
        response.end();
        return;
      }
      if (path === ANALYTICS_INGEST_PATH && analytics !== undefined) {
        if (request.method !== 'POST') return notFound(response);
        return await ingestAnalytics(request, response, analytics, allowed);
      }
      const submitting = SUBMIT.exec(path);
      if (submitting !== null) {
        if (request.method !== 'POST') return notFound(response);
        return await submit(request, response, submitting[1] ?? '');
      }
      const statusOf = STATUS.exec(path);
      if (statusOf !== null && request.method === 'GET') return status(response, statusOf[1] ?? '');
      const downloading = DOWNLOAD.exec(path);
      if (downloading !== null && request.method === 'GET') return await download(response, downloading[1] ?? '');
      return notFound(response);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      refusal(response, error instanceof MalformedUpload
        ? createError('InvalidInput', { expectation: 'file-selection' })
        : createError('Internal', {}));
    }
  };
}
