/**
 * Every request a rendered page makes, decided and made outside the browser — SEC-06.
 *
 * The browser runs in a job container with no network at all (FR-227, SEC-02), so it cannot
 * fetch anything by itself. Instead the adapter pauses each request the page makes, over the
 * remote-debugging pipe, and hands it here. This module is then the only thing in the path
 * between a page and the internet, and it decides per request, on every request:
 *
 *   1. **The address is a web address** — `http` or `https`, no credentials in it.
 *   2. **The host is on the allowlist, by exact name.** An allowlist, not a blocklist:
 *      anything not named is refused, so a spelling of an internal address nobody thought
 *      of is refused along with the ones somebody did. See `address-policy.ts`.
 *   3. **The host resolves, and every address it resolves to is public.** Loopback, the
 *      private ranges, link-local (where cloud metadata lives), and everything else
 *      `isPrivateAddress` names are refused. One private answer among public ones refuses
 *      the name whole: a name with one private answer is a name somebody can steer.
 *   4. **The connection goes to the address that was checked.** The name is resolved once,
 *      here, and the socket is opened to that address, with the name kept for the `Host`
 *      header and for TLS. That is what defeats DNS rebinding: a name that answered with a
 *      public address when it was checked gets no second chance to answer `169.254.169.254`.
 *
 * Redirects are not followed here. A 3xx goes back to the browser as it came, with its
 * `Location` made absolute, and the browser's next request is paused and arrives here like
 * any other — so the check after a redirect is not a separate code path that could be
 * forgotten, it is the same check. A public page that redirects to the metadata address is
 * refused at step 3 of the second request.
 *
 * Only `GET` and `HEAD`: a renderer has no reason to send anything, and a `POST` to an
 * allowlisted host is a write somebody else's page made in the operator's name. Cookies and
 * credentials are never forwarded in either direction.
 *
 * What a render may fetch in total is bounded by bytes and by request count, both from
 * configuration (DC-09); past either, requests fail and the page renders without them.
 *
 * Nothing here logs. A URL is the user's and may carry anything (SEC-11).
 */

import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

import { isPrivateAddress, normalisedHost, refusalFor, type AddressRefusal } from '../capabilities/address-policy.js';

/** Resolve a host name to its addresses. A seam, so tests decide what a name resolves to. */
export type Resolve = (host: string) => Promise<readonly string[]>;

export const systemResolve: Resolve = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

/**
 * Where a connection to a checked address actually goes. The identity in production, and
 * never consulted before the check: a test uses it to send a connection meant for a public
 * address to a server on this machine, and the check it follows is the production one.
 */
export type Route = (address: string, port: number) => { readonly address: string; readonly port: number };

const DIRECT: Route = (address, port) => ({ address, port });

export interface EgressSettings {
  readonly allowlist: ReadonlySet<string>;
  readonly resolve: Resolve;
  /** Tests only; see `Route`. */
  readonly route?: Route;
  /** The most response bytes one render may fetch, after decompression. */
  readonly maxBytes: number;
  /** The most requests one render may make. */
  readonly maxRequests: number;
  /** Aborts every request in flight; the render's own signal, or its end. */
  readonly signal: AbortSignal;
}

/** A request as the browser made it. */
export interface PageRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * Why a destination was refused. `AddressRefusal` is what can be told from the address;
 * `resolves-to-private` is what only resolving it shows.
 */
export type DestinationRefusal = AddressRefusal | 'resolves-to-private';

export type EgressAnswer =
  /** The destination is not one the renderer may reach. Nothing was sent. */
  | { readonly kind: 'refused'; readonly reason: DestinationRefusal }
  /** The destination was allowed and the request did not succeed, or was not made. */
  | { readonly kind: 'failed'; readonly reason: 'network' | 'method' | 'limit' }
  | {
      readonly kind: 'response';
      readonly status: number;
      readonly headers: readonly (readonly [name: string, value: string])[];
      readonly body: Uint8Array;
    };

/** Request headers worth passing on. Cookies, authorisation and the rest are not. */
const FORWARDED_REQUEST = new Set(['accept', 'accept-language', 'user-agent', 'referer', 'origin', 'range']);

/** Response headers the browser needs to render what it was sent, and nothing else. */
const FORWARDED_RESPONSE = new Set(['content-type', 'content-language', 'content-range', 'location']);

const METHODS = new Set(['GET', 'HEAD']);

/** Thrown inside the read when a response would spend more than the render has left. */
const OVER_BUDGET = new Error('over-budget');

const DEFAULT_PORT: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 }; // config-exempt: the default ports of the two schemes, RFC 9110

/** Decompressions this module reads; anything else is a failed request rather than noise. */
const DECODERS: Readonly<Record<string, () => Transform>> = {
  gzip: createGunzip,
  'x-gzip': createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

/** The guard for one render. Its byte and request budgets are that render's. */
export class Egress {
  private requests = 0;
  private bytes = 0;
  private readonly route: Route;

  constructor(private readonly settings: EgressSettings) {
    this.route = settings.route ?? DIRECT;
  }

  /**
   * Decide on a destination without sending anything: the check every request passes
   * before it is made, and the one a submission is given before it is queued.
   */
  async destination(url: string): Promise<
    | { readonly kind: 'allowed'; readonly url: URL; readonly address: string }
    | { readonly kind: 'refused'; readonly reason: DestinationRefusal }
    | { readonly kind: 'unresolved' }
  > {
    const refusal = refusalFor(url, this.settings.allowlist);
    if (refusal !== undefined) return { kind: 'refused', reason: refusal };
    const parsed = new URL(url);
    const host = normalisedHost(parsed.hostname);
    if (isIP(host) !== 0) return { kind: 'allowed', url: parsed, address: host };
    let addresses: readonly string[];
    try {
      addresses = await this.settings.resolve(host);
    } catch {
      return { kind: 'unresolved' };
    }
    if (addresses.length === 0) return { kind: 'unresolved' };
    if (addresses.some((address) => isIP(address) === 0 || isPrivateAddress(address))) {
      return { kind: 'refused', reason: 'resolves-to-private' };
    }
    const [address] = addresses;
    if (address === undefined) return { kind: 'unresolved' };
    return { kind: 'allowed', url: parsed, address };
  }

  /** Decide on one request and, if it is allowed, make it. Never throws. */
  async fetch(request: PageRequest): Promise<EgressAnswer> {
    const destination = await this.destination(request.url);
    if (destination.kind === 'refused') return destination;
    if (destination.kind === 'unresolved') return { kind: 'failed', reason: 'network' };
    const method = request.method.toUpperCase();
    if (!METHODS.has(method)) return { kind: 'failed', reason: 'method' };
    if (this.requests >= this.settings.maxRequests || this.bytes >= this.settings.maxBytes) {
      return { kind: 'failed', reason: 'limit' };
    }
    if (this.settings.signal.aborted) return { kind: 'failed', reason: 'network' };
    this.requests += 1;
    try {
      return await this.send(destination.url, destination.address, method, request.headers);
    } catch {
      return { kind: 'failed', reason: 'network' };
    }
  }

  private send(
    url: URL,
    address: string,
    method: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<EgressAnswer> {
    const port = url.port === '' ? (DEFAULT_PORT[url.protocol] ?? 0) : Number(url.port);
    const target = this.route(address, port);
    // The connection goes to the checked address whatever the name resolves to now. The
    // name is kept in the URL, so it is what TLS verifies and what `Host` says.
    const pinned: LookupFunction = (_hostname, options, callback) => {
      const family = isIP(target.address);
      if (options.all === true) callback(null, [{ address: target.address, family }]);
      else callback(null, target.address, family);
    };
    const outgoing: Record<string, string> = { 'accept-encoding': 'gzip, deflate, br' };
    for (const [name, value] of Object.entries(headers)) {
      if (FORWARDED_REQUEST.has(name.toLowerCase())) outgoing[name.toLowerCase()] = value;
    }
    const make = url.protocol === 'https:' ? httpsRequest : httpRequest;

    return new Promise<EgressAnswer>((resolve) => {
      const outgoingRequest = make(
        url,
        {
          method,
          port: target.port,
          headers: { ...outgoing, host: url.host },
          lookup: pinned,
          signal: this.settings.signal,
          agent: false,
        },
        (response) => {
          this.read(url, response).then(resolve, () => resolve({ kind: 'failed', reason: 'network' }));
        },
      );
      outgoingRequest.on('error', () => resolve({ kind: 'failed', reason: 'network' }));
      outgoingRequest.end();
    });
  }

  private async read(url: URL, response: IncomingMessage): Promise<EgressAnswer> {
    const status = response.statusCode ?? 0;
    const encoding = (headerValue(response, 'content-encoding') ?? 'identity').trim().toLowerCase();
    const decoder = encoding === 'identity' || encoding === '' ? undefined : DECODERS[encoding];
    if (decoder === undefined && encoding !== 'identity' && encoding !== '') {
      response.destroy();
      return { kind: 'failed', reason: 'network' };
    }
    const allowance = this.settings.maxBytes - this.bytes;
    const chunks: Buffer[] = [];
    let used = 0;
    let overBudget = false;
    // Counted after decompression, so a small compressed body cannot expand past the bound.
    const collect = async (source: AsyncIterable<Buffer>): Promise<void> => {
      for await (const chunk of source) {
        used += chunk.length;
        if (used > allowance) {
          overBudget = true;
          throw OVER_BUDGET;
        }
        chunks.push(chunk);
      }
    };
    try {
      if (decoder === undefined) await pipeline(response, collect);
      else await pipeline(response, decoder(), collect);
    } catch {
      // Which error the pipeline rejects with depends on which stage it tore down first,
      // so whether the budget ran out is recorded where it did, not read off the error.
      this.bytes += used;
      return { kind: 'failed', reason: overBudget ? 'limit' : 'network' };
    }
    this.bytes += used;

    const headers: (readonly [string, string])[] = [];
    for (const [name, value] of Object.entries(response.headers)) {
      const lower = name.toLowerCase();
      const single = Array.isArray(value) ? value[0] : value;
      if (single === undefined || !(FORWARDED_RESPONSE.has(lower) || lower.startsWith('access-control-'))) continue;
      if (lower === 'location') {
        // Absolute, so the browser's next request names exactly what this check will see.
        let absolute: string;
        try {
          absolute = new URL(single, url).href;
        } catch {
          continue;
        }
        headers.push([lower, absolute]);
      } else headers.push([lower, single]);
    }
    return { kind: 'response', status, headers, body: new Uint8Array(Buffer.concat(chunks)) };
  }
}

function headerValue(response: IncomingMessage, name: string): string | undefined {
  const value = response.headers[name];
  return Array.isArray(value) ? value[0] : value;
}
