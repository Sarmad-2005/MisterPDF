/**
 * Reading the environment — the one place in MisterPDF that does (INV-4).
 *
 * Every other package imports the validated object `index.ts` exports. A lint rule stops
 * anything outside this directory touching `process.env` or `import.meta.env`, and
 * `scripts/check-config.mjs` catches the other half, which is a host or a limit written
 * inline instead of being read from here.
 *
 * ## Why this validates rather than coerces
 *
 * `Number(process.env.WEB_TOOL_RUN_TIMEOUT_MS)` on an unset variable is `NaN`, and `NaN`
 * passed to `setTimeout` fires immediately. A deployment with one variable missing would
 * not fail at boot — it would time out every operation a user attempted, which is the
 * worst of both outcomes: broken, and broken somewhere nobody is looking. So a malformed
 * or missing variable throws here, at startup, naming the variable.
 *
 * These throws are deliberately outside the error taxonomy. The taxonomy describes
 * failures a *user* can be told about (UI-10), and a misconfigured deployment is not one
 * of those: there is no corrective action the person on the other end can take. It is an
 * operator-facing failure, and the message therefore names the variable, which is exactly
 * what a `ToolError` may never do.
 */

/**
 * `import.meta.env`, if a bundler defined it.
 *
 * Read through a cast rather than a type augmentation, and the reason is worth recording so
 * that nobody restores the augmentation. Node's own `ImportMeta` has no `env`, so plain
 * `tsc` needs it declared — but Astro's `astro/client` types declare `env: ImportMetaEnv`,
 * and a second declaration of the same property with a different type is a compile error in
 * the half of the tree that `astro check` covers. One augmentation cannot satisfy both type
 * environments, because they disagree about whether the property exists at all.
 *
 * The cast is narrow and the value is checked before it is used, which is the honest shape
 * of the thing anyway: this property may or may not be there, and the code already has to
 * cope with both.
 */
function bundlerEnvironment(): Readonly<Record<string, string | undefined>> | undefined {
  const meta = import.meta as unknown as { readonly env?: unknown };
  const env = meta.env;
  if (typeof env !== 'object' || env === null) return undefined;
  return env as Readonly<Record<string, string | undefined>>;
}

/**
 * Where variables come from.
 *
 * Both sources, merged, rather than one or the other. The web tier reads this file at
 * *build* time, when Astro pre-renders a route (DC-01), and Astro loads `.env` into
 * `import.meta.env` rather than into `process.env` — while the server tier under plain
 * Node has `process.env` and no `import.meta.env` at all. A reader that picked one would
 * work on one tier and silently see nothing on the other, which surfaces as "variable is
 * not set" for a variable that is plainly set, in the tier nobody was testing.
 *
 * `import.meta.env` wins on a collision, because that is the one the tooling populated
 * from the operator's `.env` file.
 */
function source(): Readonly<Record<string, string | undefined>> {
  const merged: Record<string, string | undefined> = {};

  // Each access guarded on its own: neither global is declared on both tiers, and a
  // compound condition would still evaluate the member access on the failing one.
  if (typeof process !== 'undefined' && typeof process.env === 'object') {
    Object.assign(merged, process.env);
  }

  const bundled = bundlerEnvironment();
  if (bundled !== undefined) {
    Object.assign(merged, bundled);
  }

  return merged;
}

/** A variable that is absent, empty, or only whitespace is absent. */
function raw(name: string): string | undefined {
  const value = source()[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Report a bad variable.
 *
 * Operator-facing, so it names the variable and says what was expected. It does not quote
 * the value: a variable can hold a credential, and a boot log is a place a credential
 * should never be written (SEC-09).
 */
function invalid(name: string, expectation: string): never {
  throw new Error(`Environment variable ${name} ${expectation}. See .env.example.`);
}

/**
 * A required positive integer.
 *
 * `Number.parseInt` is not used: it reads `30abc` as `30` and `1e3` as `1`, so a typo
 * becomes a plausible wrong number rather than a boot failure. The pattern test is what
 * makes a malformed value loud.
 */
export function requiredPositiveInteger(name: string, bounds: Bounds): number {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  if (!/^[0-9]+$/.test(value)) invalid(name, 'must be a whole number of at least 1');

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    invalid(name, 'must be a whole number of at least 1');
  }
  if (parsed < bounds.min || parsed > bounds.max) {
    invalid(name, `must be between ${bounds.min} and ${bounds.max}`);
  }
  return parsed;
}

/**
 * The range a variable is allowed to hold.
 *
 * Required rather than optional, and this is the point of the type: a bound is how a
 * configurable limit stays a limit. DC-09 makes these changeable without a redeployment,
 * which also makes them changeable to nonsense — a 10ms run timeout fails every operation,
 * a 10-hour one hangs a phone until the browser kills the tab. Both are worse than a
 * refusal to boot.
 */
export interface Bounds {
  readonly min: number;
  readonly max: number;
}

/**
 * A required absolute origin: scheme, host, optional port, nothing else.
 *
 * Validated rather than merely read, because this one ends up in a canonical URL and in
 * structured data (FR-503). A trailing path or a stray slash there does not fail
 * anything visibly — it produces canonical URLs that disagree with the addresses the
 * pages are actually served at, which is a search-visibility problem discovered months
 * later by someone wondering why DC-03's link equity never consolidated.
 */
export function requiredOrigin(name: string): string {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  return originOf(name, value);
}

/**
 * A required list of origins, separated by commas — at least one.
 *
 * Each is held to `requiredOrigin`'s rule, and for a sharper reason: the list is compared
 * with a browser's `Origin` header character for character, so `https://misterpdf.com/` with
 * a trailing slash would match nothing and every conversion from the site would be refused
 * as cross-origin with no clue why.
 */
export function requiredOriginList(name: string): readonly string[] {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  const origins = value.split(',').map((entry) => entry.trim());
  if (origins.some((entry) => entry === '')) invalid(name, 'must be origins separated by commas, with none empty');
  return Object.freeze([...new Set(origins.map((entry) => originOf(name, entry)))]);
}

function originOf(name: string, value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    invalid(name, 'must be an absolute URL, such as https://misterpdf.com');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    invalid(name, 'must use http or https');
  }
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    invalid(name, 'must be an origin only, with no path, query or fragment');
  }
  // `URL` normalises `https://example.com` to a trailing slash. Origins are concatenated
  // with route paths that begin with one, so the trailing slash is removed here rather
  // than at every call site that would otherwise produce a double slash.
  return parsed.origin;
}

/**
 * A required whole number that may be zero.
 *
 * Separate from `requiredPositiveInteger` rather than a flag on it, because zero is a
 * meaningful answer for exactly one kind of variable — a count of something that may be
 * absent, such as proxies in front of the server — and a flag would make it available to
 * every limit, where zero is a misconfiguration that fails every request.
 */
export function requiredCount(name: string, bounds: Bounds): number {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  if (!/^[0-9]+$/.test(value)) invalid(name, 'must be a whole number');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < bounds.min || parsed > bounds.max) {
    invalid(name, `must be between ${bounds.min} and ${bounds.max}`);
  }
  return parsed;
}

/**
 * A required absolute filesystem path.
 *
 * Absolute because these name where a server process reads or writes, and a relative path
 * means "wherever the process happened to be started", which differs between a developer's
 * shell, a supervisor and a container.
 */
export function requiredAbsolutePath(name: string): string {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  if (!value.startsWith('/')) invalid(name, 'must be an absolute path');
  if (value.includes('\0')) invalid(name, 'must be a path');
  return value;
}

/**
 * A required local socket address, `unix://` followed by an absolute path — such as the
 * container daemon's. Only a socket on this machine is accepted: a daemon reached over TCP
 * would put control of every job's container on the network.
 */
export function requiredSocketAddress(name: string): string {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  if (!/^unix:\/\/\/[^\s\0]+$/.test(value)) invalid(name, 'must be unix:// followed by an absolute path');
  return value;
}

/**
 * A required choice from a fixed set, such as which adapter serves a capability (DC-10).
 * An unsupported value fails at boot, not on the first job that needs it.
 */
export function requiredChoice<const T extends string>(name: string, choices: readonly T[]): T {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  const chosen = choices.find((choice) => choice === value);
  if (chosen === undefined) invalid(name, `must be one of: ${choices.join(', ')}`);
  return chosen;
}

/**
 * A required list of choices, separated by commas, each named by its key in `choices` and
 * answered with its value — such as `eng,urd` for the languages an OCR engine loads. At least
 * one, none repeated; `mandatory` are keys the list must contain, where a requirement fixes a
 * floor (FR-208's English and Urdu), so a deployment that dropped one fails at boot rather
 * than on the first document in that language.
 */
export function requiredChoiceList<const K extends string, const V extends string>(
  name: string,
  choices: Readonly<Record<K, V>>,
  mandatory: readonly K[],
): readonly V[] {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  const keys = Object.keys(choices) as K[];
  const entries = value.split(',').map((entry) => entry.trim());
  const chosen: K[] = [];
  for (const entry of entries) {
    const key = keys.find((candidate) => candidate === entry);
    if (key === undefined) invalid(name, `must be a list of: ${keys.join(', ')}`);
    if (chosen.includes(key)) invalid(name, `names ${key} twice`);
    chosen.push(key);
  }
  const missing = mandatory.filter((key) => !chosen.includes(key));
  if (missing.length > 0) invalid(name, `must include ${missing.join(', ')}`);
  return Object.freeze(chosen.map((key) => choices[key]));
}

/**
 * A required single token: a name with no whitespace, such as a container image reference.
 *
 * Whitespace is refused because these values end up as one argument to a program, and a
 * value with a space in it is a typo that would otherwise surface as a confusing failure
 * from that program rather than at boot.
 */
export function requiredToken(name: string): string {
  const value = raw(name);
  if (value === undefined) invalid(name, 'is not set');
  if (/\s/.test(value)) invalid(name, 'must not contain whitespace');
  return value;
}

/** One DNS label: letters, digits and inner hyphens, at most 63 characters (RFC 1035). */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DOTTED_QUAD = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])$/;
const IPV6 = /^[0-9a-f]*:[0-9a-f:.]*$/;

/**
 * A list of hosts, by exact name, separated by commas — an allowlist (SEC-06). May be
 * empty, and empty is the safe answer: nothing is allowed.
 *
 * Each entry is a host and nothing more: a name, a dotted-quad address or a bracketed IPv6
 * one. A wildcard is refused rather than read, because an allowlist that can say "anything
 * under example.com" is a list that permits whatever somebody later puts under it; an
 * operator who wants `cdn.example.com` names it. So is a scheme, a port or a path, which an
 * operator writing `https://example.com` means well by and which would otherwise match
 * nothing, silently.
 */
export function hostList(name: string): readonly string[] {
  const value = raw(name);
  if (value === undefined) return Object.freeze([]);
  const hosts: string[] = [];
  for (const entry of value.split(',').map((part) => part.trim().toLowerCase())) {
    if (entry === '') invalid(name, 'must be host names separated by commas, with none empty');
    if (entry.includes('*')) invalid(name, 'must name each host exactly; wildcards are not allowed');
    const host = entry.endsWith('.') ? entry.slice(0, -1) : entry;
    const bracketed = host.startsWith('[') && host.endsWith(']');
    const isName = host.length <= 253 && host.split('.').every((label) => LABEL.test(label));
    const isAddress = DOTTED_QUAD.test(host) || (bracketed && IPV6.test(host.slice(1, -1)));
    if (!isName && !isAddress) {
      invalid(name, 'must list host names only, with no scheme, port or path, such as example.com');
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  return Object.freeze(hosts);
}

/**
 * An optional origin: held to `requiredOrigin`'s rule when set, `undefined` when empty.
 *
 * For a capability that is off until an operator turns it on, where absence is the answer
 * rather than a misconfiguration — such as where analytics batches go (FR-700). A malformed
 * value still fails at boot: an operator who set it meant something by it.
 */
export function optionalOrigin(name: string): string | undefined {
  const value = raw(name);
  return value === undefined ? undefined : originOf(name, value);
}

/**
 * A list of IANA time-zone prefixes, separated by commas, or `*` alone for every zone — such
 * as where analytics consent is required (FR-723). May be empty, meaning none.
 *
 * Each entry is an area (`Europe/`) or a whole zone (`Atlantic/Reykjavik`), matched as a
 * prefix. Letters, `/`, `_`, `-` and `+` only, which is the alphabet zone names are written
 * in; anything else is a typo that would otherwise match no visitor at all, silently.
 */
export function timeZonePrefixList(name: string): readonly string[] {
  const value = raw(name);
  if (value === undefined) return Object.freeze([]);
  const entries = value.split(',').map((entry) => entry.trim());
  if (entries.some((entry) => entry === '')) invalid(name, 'must be time-zone prefixes separated by commas, with none empty');
  if (entries.includes('*')) {
    if (entries.length > 1) invalid(name, 'must be * alone, or a list of time-zone prefixes');
    return Object.freeze(['*']);
  }
  for (const entry of entries) {
    if (!/^[A-Za-z][A-Za-z0-9/_+-]*$/.test(entry)) {
      invalid(name, 'must list IANA time-zone prefixes, such as Europe/ or America/Sao_Paulo');
    }
  }
  return Object.freeze([...new Set(entries)]);
}
