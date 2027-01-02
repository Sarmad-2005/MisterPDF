/**
 * The site's analytics, in the browser — FR-700 to FR-707, FR-710, FR-721 to FR-724.
 *
 * The one module that hands `packages/ui`'s collector the platform: `fetch`, `navigator`,
 * `document`, the two storages and the time zone. Everything it decides is decided there
 * and tested there; this file only connects wires.
 *
 * ## One instance per page, made on first use
 *
 * Islands import `siteAnalytics` and pass it to `useToolRun` as their sink; the layout's
 * script imports `startSiteAnalytics`. Both reach the same module, so the bundler gives
 * them one instance. It is made on first use rather than at import because islands are
 * also rendered at build time, in Node, where there is no document: at import nothing
 * happens, and a call with no document is a call with no collector.
 *
 * ## Off unless configured
 *
 * The layout writes the configuration into the page only when `WEB_ANALYTICS_ORIGIN` is
 * set. Without it `siteAnalytics` is a sink that drops everything, no consent question is
 * shown and nothing is observed — the same as before analytics existed.
 *
 * ## The transport
 *
 * `fetch` with `keepalive`, so a batch sent as the page closes still leaves; `mode:
 * 'no-cors'` with a `text/plain` body, so there is no preflight and the response is never
 * read — there is nothing in it the page needs; and `credentials: 'omit'`, so no cookie of
 * any origin travels with it (FR-722). Its promise is never awaited; the collector catches
 * its rejection.
 */

import {
  ANALYTICS_INGEST_PATH,
  routeIdOf,
  type ClientContext,
  type RouteId,
  type ToolAnalytics,
} from '@misterpdf/core';
import {
  browserFamilyOf,
  channelOf,
  connectionClassOf,
  consentRequired,
  createSiteAnalytics,
  deviceClassOf,
  observeWebVitals,
  type SiteAnalytics,
} from '@misterpdf/ui';

/** The element the layout writes the configuration into. */
export const ANALYTICS_CONFIG_ID = 'misterpdf-analytics';
/** The consent notice the layout renders, hidden until it is needed. */
export const CONSENT_NOTICE_ID = 'misterpdf-consent';

/** What the layout writes into the page. Built from `WebConfig.analytics` at build time. */
export interface AnalyticsPageConfig {
  readonly origin: string;
  readonly maxBatchEvents: number;
  readonly flushIntervalMs: number;
  readonly consentTimeZones: readonly string[];
}

/** Parts of `navigator` the DOM library does not describe, or not everywhere. */
interface NavigatorHints {
  readonly userAgentData?: { readonly mobile?: boolean };
  readonly connection?: { readonly effectiveType?: string };
}

function readPageConfig(): AnalyticsPageConfig | undefined {
  const element = document.getElementById(ANALYTICS_CONFIG_ID);
  if (element?.textContent == null) return undefined;
  const value = JSON.parse(element.textContent) as Partial<AnalyticsPageConfig>;
  const { origin, maxBatchEvents, flushIntervalMs, consentTimeZones } = value;
  if (typeof origin !== 'string' || typeof maxBatchEvents !== 'number' || typeof flushIntervalMs !== 'number') return undefined;
  if (!Array.isArray(consentTimeZones)) return undefined;
  return { origin, maxBatchEvents, flushIntervalMs, consentTimeZones };
}

function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** A storage, or nothing where touching it throws (storage disabled, some private modes). */
function storageOf(read: () => Storage): Storage | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** FR-704: the classes, derived now, from signals that go no further than this function. */
function contextNow(): ClientContext {
  const hints = navigator as Navigator & NavigatorHints;
  return {
    device: deviceClassOf({
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints,
      ...(hints.userAgentData?.mobile === undefined ? {} : { mobileHint: hints.userAgentData.mobile }),
    }),
    browser: browserFamilyOf(navigator.userAgent),
    connection: connectionClassOf(hints.connection?.effectiveType),
  };
}

let instance: SiteAnalytics | null | undefined;

function create(): SiteAnalytics | null {
  if (typeof document === 'undefined') return null;
  const page = readPageConfig();
  if (page === undefined) return null;
  const endpoint = `${page.origin}${ANALYTICS_INGEST_PATH}`;
  return createSiteAnalytics({
    settings: { maxBatchEvents: page.maxBatchEvents, flushIntervalMs: page.flushIntervalMs },
    transport: (body) =>
      fetch(endpoint, {
        method: 'POST',
        body,
        keepalive: true,
        mode: 'no-cors',
        credentials: 'omit',
        headers: { 'content-type': 'text/plain' },
      }),
    consentRequired: consentRequired(timeZone(), page.consentTimeZones),
    consentStorage: storageOf(() => localStorage),
    sessionStorage: storageOf(() => sessionStorage),
    context: contextNow,
  });
}

function current(): SiteAnalytics | null {
  if (instance === undefined) {
    try {
      instance = create();
    } catch {
      instance = null;
    }
  }
  return instance;
}

/**
 * The sink every island hands to `useToolRun` or `useServerJob`.
 *
 * A function that looks the collector up on each call, rather than the collector's own sink,
 * so that importing it does nothing and calling it before the page is ready costs a check.
 */
export const siteAnalytics: ToolAnalytics = (event) => {
  current()?.sink(event);
};

/** The channel of this visit, read from the referrer and the landing URL's campaign tag. */
const channelNow = () =>
  channelOf({
    referrer: document.referrer,
    ownHost: location.hostname,
    campaignMedium: new URLSearchParams(location.search).get('utm_medium'),
  });

/** Show the consent notice, and act on the answer. */
function askForConsent(site: SiteAnalytics, route: RouteId): void {
  const notice = document.getElementById(CONSENT_NOTICE_ID);
  if (notice === null) return;
  notice.hidden = false;
  notice.addEventListener('click', (event) => {
    const choice = (event.target as HTMLElement | null)?.closest('[data-consent]')?.getAttribute('data-consent');
    if (choice !== 'granted' && choice !== 'denied') return;
    site.choose(choice);
    notice.hidden = true;
    // The visit begins now, from this page: nothing before the answer was remembered.
    if (choice === 'granted') site.pageViewed(route, channelNow);
  });
}

/**
 * Start measuring this page. Called once, by the layout's script.
 *
 * Nothing here runs before the page is interactive in any way a visitor would notice: it
 * reads two storages, registers observers and listeners, and may unhide the notice. A page
 * view is recorded now; vitals and the queued batch go when the page is hidden.
 */
export function startSiteAnalytics(): void {
  try {
    const site = current();
    if (site === null) return;
    const route = routeIdOf(location.pathname);

    if (site.consent() === 'undecided') askForConsent(site, route);
    else site.pageViewed(route, channelNow);

    observeWebVitals(
      { PerformanceObserver: globalThis.PerformanceObserver, performance, document },
      (metric, value) => site.vital(route, metric, value),
    );
    // Registered after the vitals observer, so that on the same `visibilitychange` the vitals
    // are queued first and then sent with everything else.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') site.flush();
    });
    addEventListener('pagehide', () => site.flush());
  } catch {
    // FR-721: a page whose measurement failed to start is a page that works unmeasured.
  }
}
