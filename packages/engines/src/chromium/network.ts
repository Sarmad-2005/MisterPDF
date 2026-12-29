/**
 * The renderer's network, closed down to the allowlist — SEC-06.
 *
 * `address-policy.ts` decides whether the address a user typed may be fetched. That is not
 * enough on its own, because a page fetches far more than its own address: stylesheets,
 * images, frames, scripts and whatever those scripts ask for, including redirects and
 * WebSockets. Inspecting each request in the page would miss the ones made outside it, so
 * the rule is put into the browser's network stack instead, where every request passes:
 *
 *   - **Every destination goes through a proxy that does not exist**, except the allowlisted
 *     hosts, which bypass it. A request anywhere else fails to connect. Loopback is removed
 *     from the browser's implicit bypass list, or `127.0.0.1` would be the way round.
 *   - **Name resolution answers only for allowlisted hosts**, and with an address this
 *     module resolved itself and checked was public. Everything else resolves to nothing.
 *     That pinning is what stops DNS rebinding: a host that answered with a public address
 *     when it was checked cannot answer with `169.254.169.254` when the browser asks.
 *   - **WebRTC may not send UDP outside the proxy**, which is to say at all.
 *
 * An allowlisted host that resolves to no public address is dropped from both lists, so it
 * fails like any other.
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import { isPrivateAddress, isPrivateHost } from '../capabilities/address-policy.js';

/**
 * Where requests that are not allowlisted are sent. `.invalid` never resolves (RFC 6761),
 * and the resolver rules below answer nothing for it in any case, so the connection fails
 * at once rather than after a timeout.
 */
const NOWHERE = 'nowhere.invalid:9'; // config-exempt: a reserved name that cannot resolve, RFC 6761

/** Resolve a host name to its addresses. A seam, so tests decide what a name resolves to. */
export type Resolve = (host: string) => Promise<readonly string[]>;

export const systemResolve: Resolve = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

/** The browser switches that enforce the allowlist. */
export async function networkSwitches(
  allowlist: ReadonlySet<string>,
  resolve: Resolve,
): Promise<readonly string[]> {
  const bypass: string[] = [];
  const mappings: string[] = [];

  for (const host of allowlist) {
    if (isPrivateHost(host)) continue;
    if (isIP(host) !== 0) {
      bypass.push(isIP(host) === 6 ? `[${host}]` : host);
      continue;
    }
    let addresses: readonly string[];
    try {
      addresses = await resolve(host);
    } catch {
      continue;
    }
    // Every address must be public. A name with one private answer among public ones is a
    // name somebody can steer, and is refused whole.
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) continue;
    const [pinned] = addresses;
    if (pinned === undefined) continue;
    bypass.push(host);
    mappings.push(`MAP ${host} ${isIP(pinned) === 6 ? `[${pinned}]` : pinned}`);
  }

  return [
    `--proxy-server=${NOWHERE}`,
    `--proxy-bypass-list=${['<-loopback>', ...bypass].join(';')}`,
    `--host-resolver-rules=${[...mappings, 'MAP * ~NOTFOUND'].join(', ')}`,
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  ];
}
