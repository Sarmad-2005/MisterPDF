/**
 * The site's analytics, assembled — FR-700 to FR-707, FR-710, FR-721, FR-723.
 *
 * The collector, the consent state and the visit's memory, put together behind the handful
 * of calls a page makes: a page was viewed, a vital was measured, the visitor answered the
 * consent question. Islands see none of this; they are handed `sink` and report runs into
 * it like they always did.
 *
 * The one piece of behaviour that lives here rather than in a part is the funnel's first
 * step: a completed run is, the first time in a visit, also a `tool-used` step. It is
 * derived here from the run event rather than reported by the island, so that no island
 * has to know the funnel exists.
 *
 * Everything the page hands in is a dependency — storage, transport, the context — so that
 * this is tested with maps and arrays, and `apps/web` is the only code that touches
 * `navigator`, `document` or `fetch`.
 */

import { report, type ClientContext, type RouteId, type ToolAnalytics, type TrafficChannel, type WebVitalMetric } from '@misterpdf/core';

import { createCollector, type AnalyticsTransport, type CollectorSettings } from './collector.js';
import {
  consentAllows,
  readConsent,
  writeConsent,
  type ConsentChoice,
  type ConsentState,
  type ConsentStorage,
} from './consent.js';
import { pageViewed, toolUsed, type SessionStorageLike } from './session.js';

export interface SiteAnalyticsDependencies {
  readonly settings: CollectorSettings;
  readonly transport: AnalyticsTransport;
  /** Whether this visitor's jurisdiction requires consent (`consentRequired`). */
  readonly consentRequired: boolean;
  /** Where the consent answer is kept: `localStorage`, or nothing where it is unavailable. */
  readonly consentStorage: ConsentStorage | undefined;
  /** Where the visit is remembered: `sessionStorage`, used only while consent allows. */
  readonly sessionStorage: SessionStorageLike | undefined;
  readonly context: () => ClientContext;
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
}

export interface SiteAnalytics {
  /** What every island is handed. */
  readonly sink: ToolAnalytics;
  /** The page was viewed. Starts a visit, or records a move between tools. */
  readonly pageViewed: (route: RouteId, channel: () => TrafficChannel) => void;
  readonly vital: (route: RouteId, metric: WebVitalMetric, value: number) => void;
  readonly consent: () => ConsentState;
  /** The visitor answered. Kept in memory even if storage refuses it, for this page at least. */
  readonly choose: (choice: ConsentChoice) => void;
  readonly flush: () => void;
}

export function createSiteAnalytics(dependencies: SiteAnalyticsDependencies): SiteAnalytics {
  let answered: ConsentChoice | undefined;
  const consent = (): ConsentState =>
    dependencies.consentRequired && answered !== undefined
      ? answered
      : readConsent(dependencies.consentStorage, dependencies.consentRequired);

  const collector = createCollector(dependencies.settings, {
    transport: dependencies.transport,
    consent,
    context: dependencies.context,
    ...(dependencies.schedule === undefined ? {} : { schedule: dependencies.schedule }),
  });

  /** The visit's memory, only while consent allows remembering a visit at all. */
  const visit = (): SessionStorageLike | undefined =>
    consentAllows(consent()) ? dependencies.sessionStorage : undefined;

  const sink: ToolAnalytics = (event) => {
    try {
      collector.sink(event);
      if (event.type !== 'tool-run' || event.outcome !== 'completed') return;
      const storage = visit();
      if (storage === undefined) return;
      for (const step of toolUsed(storage)) collector.sink(step);
    } catch {
      // FR-721.
    }
  };

  return {
    sink,
    pageViewed: (route, channel) => {
      try {
        const storage = visit();
        if (storage === undefined) return;
        for (const event of pageViewed(storage, route, channel)) collector.sink(event);
      } catch {
        // FR-721.
      }
    },
    vital: (route, metric, value) => {
      report(sink, { type: 'web-vital', route, metric, value });
    },
    consent,
    choose: (choice) => {
      answered = choice;
      writeConsent(dependencies.consentStorage, choice);
    },
    flush: collector.flush,
  };
}
