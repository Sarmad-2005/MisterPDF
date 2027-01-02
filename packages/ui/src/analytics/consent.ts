/**
 * Whether consent is needed, and whether it was given — FR-723, DP-05.
 *
 * ## Where consent is required
 *
 * A pre-rendered page (DC-01) cannot read the request's country, and the browser does not
 * expose one. What it does expose is its time zone, which is a good proxy for jurisdiction
 * at the granularity that matters here: `Europe/…` is where the ePrivacy Directive and the
 * GDPR apply. The operator lists the time-zone prefixes that require consent
 * (`WEB_ANALYTICS_CONSENT_TIMEZONES`), or `*` for everywhere.
 *
 * The proxy fails in one direction only, by design. A browser whose time zone cannot be
 * read is treated as requiring consent. A traveller whose clock is set to home is asked, or
 * not asked, according to home — which is the jurisdiction they would expect.
 *
 * ## Where the answer is kept
 *
 * In `localStorage`, under one key, as `granted` or `denied`. Storing a consent decision is
 * strictly necessary to honour it — without it the question is asked on every page — so it
 * needs no consent of its own. It is not a cookie, is never sent anywhere, and identifies
 * nobody: every visitor who accepted has the same value.
 */

/** Where consent stands. `not-required` and `granted` allow; the other two withhold. */
export type ConsentState = 'not-required' | 'undecided' | 'granted' | 'denied';

export type ConsentChoice = 'granted' | 'denied';

export const consentAllows = (state: ConsentState): boolean => state === 'not-required' || state === 'granted';

/** The wildcard prefix: consent is required everywhere. */
const EVERYWHERE = '*';

/** The storage key. A name, not a tunable. */
export const CONSENT_STORAGE_KEY = 'misterpdf.analytics-consent';

/** The part of `Storage` this module uses, so a test can hand it a map. */
export interface ConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Does a visitor in `timeZone` need to be asked? `undefined` means it could not be read. */
export function consentRequired(timeZone: string | undefined, prefixes: readonly string[]): boolean {
  if (prefixes.includes(EVERYWHERE)) return true;
  if (timeZone === undefined || timeZone === '') return true;
  return prefixes.some((prefix) => timeZone.startsWith(prefix));
}

/**
 * The consent state now.
 *
 * Storage that throws — Safari's private mode, a browser with storage disabled — reads as
 * undecided, so a visitor whose answer cannot be remembered is not assumed to have agreed.
 */
export function readConsent(storage: ConsentStorage | undefined, required: boolean): ConsentState {
  if (!required) return 'not-required';
  try {
    const stored = storage?.getItem(CONSENT_STORAGE_KEY);
    return stored === 'granted' || stored === 'denied' ? stored : 'undecided';
  } catch {
    return 'undecided';
  }
}

/** Remember an answer. Returns false if it could not be kept, so the banner can stay. */
export function writeConsent(storage: ConsentStorage | undefined, choice: ConsentChoice): boolean {
  try {
    storage?.setItem(CONSENT_STORAGE_KEY, choice);
    return storage !== undefined;
  } catch {
    return false;
  }
}
