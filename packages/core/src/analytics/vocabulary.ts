/**
 * The words analytics is allowed to use — FR-702 to FR-707, FR-710, FR-715, FR-720.
 *
 * Every value an analytics event carries is a number or one of the literals below. That is
 * the whole of FR-720 at the type level: a file name, a document title or a line of
 * extracted text has nowhere to go, because no field accepts a `string` that was not listed
 * here first. The server's decoder (`decode.ts`) checks the same lists at runtime, because
 * the browser is not trusted to have been compiled by us.
 *
 * Each list is a `const` array with its type derived from it, so the runtime check and the
 * compile-time check cannot drift: there is one list, read twice.
 *
 * ## Derived at collection time, not stored raw (FR-704)
 *
 * Device class, browser family and connection class are worked out in the browser from the
 * user agent, the viewport and the Network Information API, and only the class leaves the
 * device. The user agent string itself is never transmitted and never stored, because a
 * full user agent plus a time zone is most of a fingerprint (FR-724).
 */

import type { QuotaScope } from '../errors/kinds.js';
import { TOOL_IDS, type RegisteredToolId } from '../registry/ids.js';

// ---- input size (FR-702) ---------------------------------------------------------------

/**
 * Input size, in bands rather than bytes.
 *
 * FR-702 asks for bands, and the reason is FR-724 as much as FR-720: an exact byte count is
 * close to unique for a given document, so a sequence of them can link runs on one file
 * together. A band is shared by millions of files. The edges follow the limits users meet
 * (FR-221's 25MB, HW-02's 50MB) so the distribution answers "how many runs came close to a
 * limit", which is the question worth asking of it.
 */
export const SIZE_BANDS = [
  'under-1mb',
  '1-5mb',
  '5-10mb',
  '10-25mb',
  '25-50mb',
  '50-100mb',
  'over-100mb',
] as const;
export type SizeBand = (typeof SIZE_BANDS)[number];

const BYTES_PER_MB = 1_000_000; // config-exempt: unit conversion, not a tunable limit

/** Upper edge of each band but the last, in megabytes. Measurement vocabulary, not a limit. */
const BAND_EDGES_MB: readonly (readonly [number, SizeBand])[] = [
  [1, 'under-1mb'],
  [5, '1-5mb'],
  [10, '5-10mb'],
  [25, '10-25mb'],
  [50, '25-50mb'],
  [100, '50-100mb'],
];

/** The band a total input size falls in. A negative or non-finite size is treated as zero. */
export function sizeBandOf(bytes: number): SizeBand {
  const size = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  for (const [edge, band] of BAND_EDGES_MB) {
    if (size < edge * BYTES_PER_MB) return band;
  }
  return 'over-100mb';
}

// ---- client context (FR-704) -----------------------------------------------------------

export const DEVICE_CLASSES = ['mobile', 'tablet', 'desktop', 'unknown'] as const;
export type DeviceClass = (typeof DEVICE_CLASSES)[number];

export const BROWSER_FAMILIES = [
  'chrome',
  'safari',
  'firefox',
  'edge',
  'samsung-internet',
  'opera',
  'other',
] as const;
export type BrowserFamily = (typeof BROWSER_FAMILIES)[number];

/** The Network Information API's `effectiveType`, plus `unknown` where it is not exposed. */
export const CONNECTION_CLASSES = ['slow-2g', '2g', '3g', '4g', 'unknown'] as const;
export type ConnectionClass = (typeof CONNECTION_CLASSES)[number];

// ---- routes and traffic source (FR-705, FR-706, FR-707, FR-711) ------------------------

/**
 * A route as analytics names it: a tool, the home page, or anything else.
 *
 * Not a path. A path is a string the visitor can put anything into — a query string, a
 * fragment, a mistyped slug that happens to be their client's name — and `other` is where
 * all of that goes.
 */
export type RouteId = RegisteredToolId | 'home' | 'other';

export const ROUTE_IDS: readonly RouteId[] = [...TOOL_IDS, 'home', 'other'];

const TOOL_ID_SET: ReadonlySet<string> = new Set(TOOL_IDS);

export function isToolId(value: string): value is RegisteredToolId {
  return TOOL_ID_SET.has(value);
}

/** The route a path is, by DC-02's flat layout: `/` is home and `/<slug>` is a tool. */
export function routeIdOf(pathname: string): RouteId {
  const trimmed = pathname.replace(/\/+$/, '');
  if (trimmed === '') return 'home';
  const slug = trimmed.slice(1);
  return isToolId(slug) ? slug : 'other';
}

/**
 * Where a session came from, at channel level — FR-705.
 *
 * The referrer's host is read in the browser to choose one of these and is then dropped: a
 * referring URL can carry a search query, and a search query is the visitor's own words.
 */
export const TRAFFIC_CHANNELS = [
  'direct',
  'organic-search',
  'paid-search',
  'social',
  'email',
  'referral',
  'internal',
] as const;
export type TrafficChannel = (typeof TRAFFIC_CHANNELS)[number];

// ---- Core Web Vitals (FR-707) ----------------------------------------------------------

export const WEB_VITAL_METRICS = ['lcp', 'cls', 'inp', 'fcp', 'ttfb'] as const;
export type WebVitalMetric = (typeof WEB_VITAL_METRICS)[number];

// ---- funnel and revenue (FR-710, FR-713, FR-715) ---------------------------------------

/**
 * The conversion funnel — FR-710.
 *
 * `tool-used` is observed in the browser, once per session. The other three are facts only
 * the server knows — an account created, a trial started, a payment taken — and arrive
 * through the analytics service from the services that own them, never from a browser.
 */
export const FUNNEL_STEPS = ['tool-used', 'registration', 'trial-start', 'paid-conversion'] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/** Subscription lifecycle — FR-713, as the Merchant of Record's webhooks report it (FR-404). */
export const SUBSCRIPTION_CHANGES = [
  'trial-start',
  'conversion',
  'renewal',
  'downgrade',
  'cancellation',
] as const;
export type SubscriptionChange = (typeof SUBSCRIPTION_CHANGES)[number];

/** Whether an exhausted allowance was a free one or a paid one — FR-715. */
export const QUOTA_TIERS = ['free', 'paid'] as const;
export type QuotaTier = (typeof QUOTA_TIERS)[number];

export const QUOTA_SCOPES: readonly QuotaScope[] = [
  'anonymous-daily',
  'free-tier',
  'subscription',
  'organization',
  'api-key',
];

/**
 * The tier a quota scope belongs to.
 *
 * Derived rather than stated by the caller, so that the one distinction FR-715 asks for is
 * made in one place. An exhausted anonymous or free-tier allowance is a visitor who might
 * pay; an exhausted paid one is a customer who already does and has hit a ceiling, which
 * is a pricing problem rather than a conversion opportunity.
 */
export function quotaTierOf(scope: QuotaScope): QuotaTier {
  switch (scope) {
    case 'anonymous-daily':
    case 'free-tier':
      return 'free';
    case 'subscription':
    case 'organization':
    case 'api-key':
      return 'paid';
  }
}

/** The AI tier's operations (FR-302 to FR-306), for metered cost (FR-714). */
export const AI_OPERATIONS = ['summarize', 'chat', 'translate', 'extract-tables', 'extract-fields'] as const;
export type AiOperation = (typeof AI_OPERATIONS)[number];

/** Is `value` one of `list`? The membership test every decoder in this module uses. */
export function isOneOf<const T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}
