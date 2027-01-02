/**
 * The ingestion route — FR-700, FR-720, FR-721, INV-3, INV-6.
 *
 * Over a real server on a loopback port and a port that records what it was handed, so the
 * assertions are about what the route passes on — and, for INV-6, about what it does not:
 * nothing about the request beyond its body reaches the service.
 */

import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { ANALYTICS_INGEST_PATH } from '@misterpdf/core';

import type { AnalyticsPort } from './analytics-port.js';
import type { JobsPort } from './jobs-port.js';
import { createRouter } from './router.js';

const SITE_ORIGIN = 'https://misterpdf.test'; // config-exempt: the one web origin allowed, under test
const OTHER_ORIGIN = 'https://elsewhere.test'; // config-exempt: an origin nobody listed, under test
const PUBLIC_ORIGIN = 'https://api.misterpdf.test'; // config-exempt: the origin URLs are built on, under test

const unusedJobs = {} as JobsPort;
const BATCH = JSON.stringify({ v: 1, events: [{ type: 'tool-started', tool: 'merge-pdf', tier: 'client', inputCount: 1, inputSizeBand: '1-5mb' }] });

let server: Server | undefined;

async function serve(port: AnalyticsPort | undefined, maxBodyBytes = 10_000): Promise<string> {
  const route = createRouter(
    unusedJobs,
    { publicOrigin: PUBLIC_ORIGIN, trustedProxyHops: 0, allowedOrigins: [SITE_ORIGIN] },
    port === undefined ? undefined : { port, settings: { maxBodyBytes } },
  );
  server = createServer((request, response) => void route(request, response));
  server.listen(0, 'localhost');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  return `http://${host}:${address.port}${ANALYTICS_INGEST_PATH}`;
}

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve));
  server = undefined;
});

function recording(answer: ReturnType<AnalyticsPort['ingest']> | 'refuse' = { accepted: 1, rejected: 0 }, limit = Number.POSITIVE_INFINITY) {
  const received: unknown[] = [];
  const clients: string[] = [];
  const port: AnalyticsPort = {
    admit: (client) => {
      clients.push(client);
      return clients.length <= limit ? { admitted: true } : { admitted: false, retryAfterMs: 1_500 };
    },
    ingest: (body) => {
      received.push(body);
      return answer === 'refuse' ? undefined : answer;
    },
  };
  return { port, received, clients };
}

/** `origin: null` sends none, as a request from outside a browser would. */
const post = (url: string, body: string, origin: string | null = SITE_ORIGIN) =>
  fetch(url, {
    method: 'POST',
    body,
    headers: { 'content-type': 'text/plain', ...(origin === null ? {} : { origin }), 'user-agent': 'Mozilla/5.0 (Test)' },
  });

describe('POST /v1/analytics/events', () => {
  it('hands the parsed body to the service and answers with nothing', async () => {
    const { port, received } = recording();
    const response = await post(await serve(port), BATCH);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(received).toEqual([JSON.parse(BATCH)]);
  });

  it('passes the service the body and nothing else about the request (INV-6)', async () => {
    const { port, received } = recording();
    await post(await serve(port), BATCH);
    // No address, no user agent, no headers: the port takes one argument, and it is the body.
    expect(JSON.stringify(received)).not.toContain('Mozilla');
    expect(JSON.stringify(received)).not.toContain('127.0.0.1'); // config-exempt: the loopback address the test server sees, asserted absent
  });

  it('refuses a batch from an origin the operator did not list, or with none', async () => {
    const { port, received } = recording();
    const url = await serve(port);
    expect((await post(url, BATCH, OTHER_ORIGIN)).status).toBe(403);
    expect((await post(url, BATCH, null)).status).toBe(403);
    expect(received).toEqual([]);
  });

  it('refuses a body past the ceiling without handing any of it on', async () => {
    const { port, received } = recording();
    const response = await post(await serve(port, 64), BATCH.padEnd(200, ' '));
    expect(response.status).toBe(413);
    expect(received).toEqual([]);
  });

  it('refuses what is not JSON, and what the service says is not a batch', async () => {
    const url = await serve(recording('refuse').port);
    expect((await post(url, '{not json')).status).toBe(400);
    expect((await post(url, BATCH)).status).toBe(400);
  });

  it('refuses a client past its limit before reading the body, and says when to retry', async () => {
    const { port, received } = recording(undefined, 2);
    const url = await serve(port);
    expect((await post(url, BATCH)).status).toBe(204);
    expect((await post(url, BATCH)).status).toBe(204);
    const refused = await post(url, BATCH);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('2');
    // The third body never reached the service.
    expect(received).toHaveLength(2);
  });

  it('counts the client by the same unit as the conversion quota', async () => {
    const { port, clients } = recording();
    await post(await serve(port), BATCH);
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatch(/^ipv[46] /);
  });

  it('asks about the limit only for a batch from a listed origin', async () => {
    const { port, clients } = recording();
    await post(await serve(port), BATCH, OTHER_ORIGIN);
    expect(clients).toEqual([]);
  });

  it('does not exist on a server without analytics', async () => {
    const response = await post(await serve(undefined), BATCH);
    expect(response.status).toBe(404);
  });

  it('answers a GET as not found', async () => {
    const url = await serve(recording().port);
    expect((await fetch(url, { headers: { origin: SITE_ORIGIN } })).status).toBe(404);
  });
});
