/**
 * Who a request is from, as the quota counts it — FR-228.
 *
 * The socket's address, unless the operator has said how many proxies stand in front
 * (`API_TRUSTED_PROXY_HOPS`); then the address that many hops back in `X-Forwarded-For`,
 * counted from the right, because only the entries the operator's own proxies appended can
 * be believed — anything further left was written by the client.
 *
 * IPv6 is counted per /64. A single subscriber is routinely given a whole /64, so counting
 * individual addresses would give one person eighteen quintillion allowances.
 */

import { isIPv4, isIPv6 } from 'node:net';

const MAPPED_V4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;
const V6_GROUPS = 8; // config-exempt: an IPv6 address is eight 16-bit groups
const V6_PREFIX_GROUPS = 4; // config-exempt: /64, the allocation unit for one subscriber

/** The first four groups of an IPv6 address, written out in full. */
function prefix64(address: string): string | undefined {
  const [head = '', tail = '', ...extra] = address.split('::');
  if (extra.length > 0) return undefined;
  const left = head === '' ? [] : head.split(':');
  const right = tail === '' ? [] : tail.split(':');
  const missing = V6_GROUPS - left.length - right.length;
  const groups = address.includes('::') ? [...left, ...Array.from({ length: missing }, () => '0'), ...right] : left;
  if (groups.length !== V6_GROUPS) return undefined;
  return groups.slice(0, V6_PREFIX_GROUPS).map((group) => group.toLowerCase().padStart(4, '0')).join(':');
}

/** The unit the quota counts for an address, or `undefined` if it is not one. */
export function quotaUnit(address: string | undefined): string | undefined {
  if (address === undefined) return undefined;
  const bare = address.trim().replace(/^\[(.*)\]$/, '$1').replace(/%.*$/, '');
  const mapped = MAPPED_V4.exec(bare)?.[1];
  if (mapped !== undefined && isIPv4(mapped)) return `ipv4 ${mapped}`;
  if (isIPv4(bare)) return `ipv4 ${bare}`;
  if (isIPv6(bare)) {
    const prefix = prefix64(bare);
    return prefix === undefined ? undefined : `ipv6 ${prefix}::/64`;
  }
  return undefined;
}

/** The address a request is counted against. */
export function clientUnit(socketAddress: string | undefined, forwardedFor: string | undefined, trustedHops: number): string | undefined {
  if (trustedHops === 0) return quotaUnit(socketAddress);
  const hops = (forwardedFor ?? '').split(',').map((hop) => hop.trim()).filter((hop) => hop !== '');
  // The proxy nearest the server is the socket; each trusted proxy before it appended one entry.
  const candidate = hops[hops.length - trustedHops];
  return quotaUnit(candidate ?? socketAddress);
}
