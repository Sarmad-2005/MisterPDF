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
/**
 * `import.meta.env`, as the bundler defines it.
 *
 * Node's own `ImportMeta` has no `env`, so the property has to be declared before it can
 * be read. Declared rather than cast: a double cast through `unknown` would assert a
 * shape that may not be there, whereas this states the truth — a bundler adds this
 * property and plain Node does not, which is why it is optional and why `source()` tests
 * for it before using it.
 *
 * Global, because `ImportMeta` is a global interface and TypeScript has nowhere else to
 * put the augmentation. It widens no boundary: reading `import.meta.env` outside this
 * package is a lint error whether or not the type exists (INV-4).
 */
declare global {
  interface ImportMeta {
    readonly env?: Readonly<Record<string, string | undefined>>;
  }
}

function source(): Readonly<Record<string, string | undefined>> {
  const merged: Record<string, string | undefined> = {};

  // Each access guarded on its own: neither global is declared on both tiers, and a
  // compound condition would still evaluate the member access on the failing one.
  if (typeof process !== 'undefined' && typeof process.env === 'object') {
    Object.assign(merged, process.env);
  }

  if (typeof import.meta.env === 'object') {
    Object.assign(merged, import.meta.env);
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
