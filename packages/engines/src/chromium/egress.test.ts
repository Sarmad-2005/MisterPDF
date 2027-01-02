/**
 * The egress guard, without a browser — SEC-06.
 *
 * Every connection the guard allows is routed to a server on this machine, whatever address
 * it was checked against, so a request the guard wrongly allowed arrives here and is
 * counted. The checks are the production ones; only where an allowed connection lands is
 * moved. The same cases run against a real browser in `chromium.test.ts`.
 */

import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { allowlistOf } from '../capabilities/address-policy.js';
import { Egress, type EgressSettings, type Resolve } from './egress.js';

const LOOPBACK = '127.0.0.1'; // config-exempt: SEC-06 test, where the test server listens
const METADATA = '169.254.169.254'; // config-exempt: SEC-06 test, the cloud metadata address the guard must refuse
const PUBLIC = '93.184.216.34'; // config-exempt: SEC-06 test, a public answer the test route sends to a local server

const NAMES: Readonly<Record<string, readonly string[]>> = {
  'public.example': [PUBLIC],
  'internal.example': ['10.0.0.1'], // config-exempt: SEC-06 test, a private answer the guard must refuse
  'metadata.example': [METADATA],
  'mixed.example': [PUBLIC, '192.168.1.1'], // config-exempt: SEC-06 test, a private answer the guard must refuse
  'six.example': ['fd00::1'],
  'nonsense.example': ['not-an-address'],
};

const resolveFrom: Resolve = (host) => {
  const found = NAMES[host];
  return found === undefined ? Promise.reject(new Error('not-found')) : Promise.resolve(found);
};

interface Received {
  readonly path: string;
  readonly method: string;
  readonly headers: IncomingHttpHeaders;
}

let server: Server;
let port = 0;
let received: Received[] = [];
/** Where each allowed connection was checked to go, as the route was told. */
let routed: string[] = [];

const BIG = Buffer.alloc(64 * 1024, 'x');

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? '';
    received.push({ path, method: request.method ?? '', headers: request.headers });
    switch (path) {
      case '/redirect-to-metadata':
        response.writeHead(302, { location: `http://${METADATA}/latest/meta-data/` });
        response.end();
        return;
      case '/relative-redirect':
        response.writeHead(301, { location: '/moved' });
        response.end();
        return;
      case '/with-cookie':
        response.writeHead(200, {
          'content-type': 'text/html',
          'set-cookie': 'session=abc',
          'access-control-allow-origin': '*',
          'x-internal': 'kept-inside',
        });
        response.end('<p>page</p>');
        return;
      case '/big':
        response.end(BIG);
        return;
      case '/bomb':
        // Small on the wire, far larger once decompressed: the bound is on what it becomes.
        response.writeHead(200, { 'content-encoding': 'gzip' });
        response.end(gzipSync(BIG));
        return;
      case '/gzipped':
        response.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'text/plain' });
        response.end(gzipSync(Buffer.from('unzipped text')));
        return;
      case '/odd-encoding':
        response.writeHead(200, { 'content-encoding': 'compress' });
        response.end('xx');
        return;
      default:
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end(`fetched ${path}`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  received = [];
  routed = [];
});

function guard(overrides: Partial<EgressSettings> = {}): Egress {
  return new Egress({
    allowlist: allowlistOf(['public.example', 'internal.example', 'metadata.example', 'mixed.example', 'six.example', 'nonsense.example', 'unknown.example']),
    resolve: resolveFrom,
    route: (address) => {
      routed.push(address);
      return { address: LOOPBACK, port };
    },
    maxBytes: 1024 * 1024,
    maxRequests: 20,
    signal: new AbortController().signal,
    ...overrides,
  });
}

const get = (url: string, headers: Record<string, string> = {}): { url: string; method: string; headers: Record<string, string> } => ({
  url,
  method: 'GET',
  headers,
});

const text = (body: Uint8Array): string => Buffer.from(body).toString('utf8');

describe('Egress, the six SEC-06 cases', () => {
  it.each([
    ['127.0.0.1', `http://${LOOPBACK}/`], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ['10.0.0.1', 'http://10.0.0.1/'], // config-exempt: SEC-06 test, a private address the guard must refuse
    ['192.168.1.1', 'http://192.168.1.1/'], // config-exempt: SEC-06 test, a private address the guard must refuse
    ['169.254.169.254', `http://${METADATA}/latest/meta-data/`], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  ])('refuses %s, even when it is allowlisted, and sends nothing', async (literal, url) => {
    const answer = await guard({ allowlist: allowlistOf(['public.example', literal]) }).fetch(get(url));
    expect(answer).toEqual({ kind: 'refused', reason: 'private-address' });
    expect(received).toEqual([]);
    expect(routed).toEqual([]);
  });

  it('refuses the redirect from a public URL to 169.254.169.254, at the request that follows it', async () => {
    const egress = guard({ allowlist: allowlistOf(['public.example', METADATA]) });
    const first = await egress.fetch(get('http://public.example/redirect-to-metadata')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(first).toMatchObject({
      kind: 'response',
      status: 302,
      headers: [['location', `http://${METADATA}/latest/meta-data/`]],
    });
    // The browser's next request is the redirect's target, and it is checked like any other.
    const location = first.kind === 'response' ? (first.headers.find(([name]) => name === 'location')?.[1] ?? '') : '';
    expect(await egress.fetch(get(location))).toEqual({ kind: 'refused', reason: 'private-address' });
    expect(received.map((entry) => entry.path)).toEqual(['/redirect-to-metadata']);
    expect(routed).toEqual([PUBLIC]);
  });

  it.each([
    ['a private address', 'http://internal.example/'], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ['the metadata address', 'http://metadata.example/latest/meta-data/'], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ['one private address among public ones', 'http://mixed.example/'], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ['a private IPv6 address', 'http://six.example/'], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ['something that is not an address', 'http://nonsense.example/'], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  ])('refuses a DNS name that resolves to %s, and sends nothing', async (_case, url) => {
    expect(await guard().fetch(get(url))).toEqual({ kind: 'refused', reason: 'resolves-to-private' });
    expect(received).toEqual([]);
    expect(routed).toEqual([]);
  });
});

describe('Egress, the allowlist', () => {
  it('fetches from an allowlisted public host, connecting to the address it checked', async () => {
    const answer = await guard().fetch(get('http://public.example/report')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(answer).toMatchObject({ kind: 'response', status: 200 });
    if (answer.kind === 'response') expect(text(answer.body)).toBe('fetched /report');
    expect(routed).toEqual([PUBLIC]);
    // The name, not the address, is what the server is told it is.
    expect(received[0]?.headers.host).toBe('public.example');
  });

  it('refuses everything when the allowlist is empty', async () => {
    const answer = await guard({ allowlist: allowlistOf([]) }).fetch(get('http://public.example/')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(answer).toEqual({ kind: 'refused', reason: 'not-allowlisted' });
    expect(received).toEqual([]);
  });

  it('refuses a subdomain of an allowlisted host, which was not named', async () => {
    expect(await guard().fetch(get('http://cdn.public.example/'))).toEqual({ kind: 'refused', reason: 'not-allowlisted' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  });

  it.each(['file:///etc/passwd', 'ftp://public.example/', 'http://user:secret@public.example/', 'not a url'])( // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    'refuses %s as not a web address',
    async (url) => {
      expect(await guard().fetch(get(url))).toEqual({ kind: 'refused', reason: 'not-a-web-address' });
    },
  );

  it('resolves each request afresh, so a name that turns private later is refused then', async () => {
    let asked = 0;
    const rebinding: Resolve = () => {
      asked += 1;
      return Promise.resolve(asked === 1 ? [PUBLIC] : [METADATA]);
    };
    const egress = guard({ resolve: rebinding });
    expect(await egress.fetch(get('http://public.example/first'))).toMatchObject({ kind: 'response' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(await egress.fetch(get('http://public.example/second'))).toEqual({ kind: 'refused', reason: 'resolves-to-private' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(received.map((entry) => entry.path)).toEqual(['/first']);
  });

  it('fails a name that does not resolve as a network failure, not a refusal', async () => {
    expect(await guard().fetch(get('http://unknown.example/'))).toEqual({ kind: 'failed', reason: 'network' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  });
});

describe('Egress, what is sent and returned', () => {
  it.each(['POST', 'PUT', 'DELETE', 'OPTIONS'])('does not send a %s', async (method) => {
    expect(await guard().fetch({ url: 'http://public.example/', method, headers: {} })).toEqual({ // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      kind: 'failed',
      reason: 'method',
    });
    expect(received).toEqual([]);
  });

  it('forwards no cookie or credential, and passes on only what rendering needs', async () => {
    await guard().fetch(
      get('http://public.example/headers', { // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
        Cookie: 'session=secret',
        Authorization: 'Bearer secret',
        'Accept-Language': 'ur',
        'X-Forwarded-For': LOOPBACK,
      }),
    );
    const headers = received[0]?.headers ?? {};
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers['x-forwarded-for']).toBeUndefined();
    expect(headers['accept-language']).toBe('ur');
  });

  it('drops a cookie the server sets, and headers the browser has no use for', async () => {
    const answer = await guard().fetch(get('http://public.example/with-cookie')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(answer.kind === 'response' ? Object.fromEntries(answer.headers) : {}).toEqual({
      'content-type': 'text/html',
      'access-control-allow-origin': '*',
    });
  });

  it('makes a relative redirect absolute, so the next check sees the whole address', async () => {
    const answer = await guard().fetch(get('http://public.example/relative-redirect')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(answer.kind === 'response' ? Object.fromEntries(answer.headers) : {}).toEqual({
      location: 'http://public.example/moved', // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    });
  });

  it('decompresses what it is sent, and tells the browser nothing was compressed', async () => {
    const answer = await guard().fetch(get('http://public.example/gzipped')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(answer.kind === 'response' ? text(answer.body) : '').toBe('unzipped text');
    expect(answer.kind === 'response' ? answer.headers.map(([name]) => name) : []).not.toContain('content-encoding');
  });

  it('fails a response in an encoding it cannot read', async () => {
    expect(await guard().fetch(get('http://public.example/odd-encoding'))).toEqual({ kind: 'failed', reason: 'network' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  });
});

describe('Egress, the bounds', () => {
  it('fails a response larger than the render has left to fetch', async () => {
    expect(await guard({ maxBytes: 1024 }).fetch(get('http://public.example/big'))).toEqual({ // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      kind: 'failed',
      reason: 'limit',
    });
  });

  it('bounds what a response decompresses to, not what it arrived as', async () => {
    expect(await guard({ maxBytes: 4096 }).fetch(get('http://public.example/bomb'))).toEqual({ // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      kind: 'failed',
      reason: 'limit',
    });
  });

  it('counts bytes across the whole render', async () => {
    const egress = guard({ maxBytes: BIG.length + 100 });
    expect(await egress.fetch(get('http://public.example/big'))).toMatchObject({ kind: 'response' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(await egress.fetch(get('http://public.example/big'))).toEqual({ kind: 'failed', reason: 'limit' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  });

  it('makes no more requests than a render is allowed', async () => {
    const egress = guard({ maxRequests: 2 });
    await egress.fetch(get('http://public.example/1')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    await egress.fetch(get('http://public.example/2')); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(await egress.fetch(get('http://public.example/3'))).toEqual({ kind: 'failed', reason: 'limit' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(received).toHaveLength(2);
  });

  it('sends nothing once the render has ended', async () => {
    const ended = new AbortController();
    ended.abort();
    expect(await guard({ signal: ended.signal }).fetch(get('http://public.example/'))).toEqual({ // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      kind: 'failed',
      reason: 'network',
    });
    expect(received).toEqual([]);
  });
});
