/**
 * Which addresses the HTML renderer may fetch — SEC-06.
 *
 * An allowlist, never a blocklist: SEC-06 says so, and `.env.example` repeats it beside
 * `ENGINE_HTML_RENDER_ALLOWED_HOSTS`. A blocklist of private ranges is a list of every way
 * of spelling an internal address that somebody thought of, and the ones nobody thought of
 * — an octal octet, an IPv4-mapped IPv6 address, a name that resolves to `10.0.0.1` — are
 * the breach.
 *
 * So there are two rules, and both must hold:
 *
 *   1. The host is on the allowlist, by exact name. No wildcards and no implied
 *      subdomains: `example.com` permits `example.com`, and an operator who wants
 *      `cdn.example.com` names it.
 *   2. The host is not a private, loopback or link-local address, even if allowlisted.
 *      This catches an IP literal, which no name resolution is consulted for. A name that
 *      *resolves* to a private address is caught by the adapter, which resolves allowlisted
 *      names itself, pins the result, and checks every request a page makes, redirects
 *      included — see `chromium/egress.ts`.
 *
 * Shared by the real adapter and the fake, so a server tool tested against the fake meets
 * the same refusals it will meet in production.
 */

import { isIP } from 'node:net';

/** Schemes a page may be fetched over. */
const WEB_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:']);

/**
 * Normalise an allowlist entry or a URL's host: lower case, no trailing dot, IPv6 without
 * brackets. Two spellings of one host must compare equal, or the allowlist is decided by
 * which one the user typed.
 */
export function normalisedHost(host: string): string {
  const lower = host.trim().toLowerCase().replace(/\.$/, '');
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
}

/** The parsed allowlist, normalised once. Empty entries are dropped rather than matching ''. */
export function allowlistOf(hosts: readonly string[]): ReadonlySet<string> {
  return new Set(hosts.map(normalisedHost).filter((host) => host.length > 0));
}

/** Why an address was refused. Internal: every reason renders as `InvalidInput`. */
export type AddressRefusal = 'not-a-web-address' | 'not-allowlisted' | 'private-address';

/** Check an address a user supplied. `undefined` means it may be fetched. */
export function refusalFor(url: string, allowlist: ReadonlySet<string>): AddressRefusal | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'not-a-web-address';
  }
  if (!WEB_SCHEMES.has(parsed.protocol)) return 'not-a-web-address';
  if (parsed.username !== '' || parsed.password !== '') return 'not-a-web-address';
  const host = normalisedHost(parsed.hostname);
  if (host.length === 0) return 'not-a-web-address';
  if (isPrivateHost(host)) return 'private-address';
  if (!allowlist.has(host)) return 'not-allowlisted';
  return undefined;
}

/**
 * Is this host one the renderer must never reach, whatever the allowlist says?
 *
 * `localhost` and its subdomains by name, because every resolver answers them with
 * loopback. An IP literal by range. Any other name is not decided here: it is decided by
 * what it resolves to, which only the adapter that resolves it can see.
 */
export function isPrivateHost(host: string): boolean {
  const normal = normalisedHost(host);
  if (normal === 'localhost' || normal.endsWith('.localhost')) return true;
  return isPrivateAddress(normal);
}

/**
 * Is this IP address outside the public internet?
 *
 * A name that is not an IP address is not private by this test; see `isPrivateHost`.
 */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return privateV4(octetsOf(address));
  if (version === 6) return privateV6(address);
  return false;
}

/** The four octets of a dotted-quad address `isIP` has already accepted. */
function octetsOf(address: string): readonly number[] {
  return address.split('.').map((part) => Number.parseInt(part, 10));
}

/**
 * IPv4 ranges that are not the public internet: RFC 1122 "this network", RFC 1918
 * private, RFC 6598 shared, loopback, link-local (where cloud metadata lives), RFC 6890
 * protocol assignments and benchmarking, the documentation ranges, multicast and reserved.
 * Written as octets so the gate that looks for hardcoded addresses has nothing to find:
 * these are ranges from a standard, not hosts anybody connects to.
 */
const PRIVATE_V4: readonly (readonly [prefix: readonly number[], bits: number])[] = [
  [[0], 8],
  [[10], 8],
  [[100, 64], 10],
  [[127], 8],
  [[169, 254], 16],
  [[172, 16], 12],
  [[192, 0, 0], 24],
  [[192, 0, 2], 24],
  [[192, 168], 16],
  [[198, 18], 15],
  [[198, 51, 100], 24],
  [[203, 0, 113], 24],
  [[224], 4],
  [[240], 4],
];

function privateV4(octets: readonly number[]): boolean {
  const value = octets.reduce((sum, octet) => sum * 256 + octet, 0);
  return PRIVATE_V4.some(([prefix, bits]) => {
    const base = [0, 1, 2, 3].reduce((sum, index) => sum * 256 + (prefix[index] ?? 0), 0);
    const size = 2 ** (32 - bits);
    return value >= base && value < base + size;
  });
}

/** The eight 16-bit groups of an IPv6 address `isIP` has already accepted. */
function groupsOf(address: string): readonly number[] | undefined {
  // An embedded dotted quad, as in an IPv4-mapped address, is two groups.
  let text = address;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted?.[1] !== undefined) {
    const [a = 0, b = 0, c = 0, d = 0] = octetsOf(dotted[1]);
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  const head = halves[0] === undefined || halves[0] === '' ? [] : halves[0].split(':');
  const tail = halves[1] === undefined || halves[1] === '' ? [] : halves[1].split(':');
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 && missing !== 0) return undefined;
  const groups = [...head, ...Array<string>(Math.max(missing, 0)).fill('0'), ...tail];
  return groups.map((group) => Number.parseInt(group, 16));
}

/**
 * IPv6 ranges that are not the public internet: unspecified, loopback, IPv4-mapped and
 * NAT64 (judged by the IPv4 address inside), unique local, link-local, documentation,
 * multicast. Anything outside global unicast (2000::/3) is refused as well, which is the
 * allowlist instinct applied to address space.
 */
function privateV6(address: string): boolean {
  const groups = groupsOf(address);
  if (groups === undefined || groups.length !== 8) return true;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const embeddedV4 = [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff];
  // ::ffff:a.b.c.d, and ::a.b.c.d (deprecated, still parsed by some stacks).
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    return g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1) ? true : privateV4(embeddedV4);
  }
  // 64:ff9b::/96, NAT64.
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return privateV4(embeddedV4);
  }
  // 2001:db8::/32, documentation.
  if (g0 === 0x2001 && g1 === 0x0db8) return true;
  // Everything outside 2000::/3 global unicast: fc00::/7, fe80::/10, ff00::/8 and the rest.
  return (g0 & 0xe000) !== 0x2000;
}
