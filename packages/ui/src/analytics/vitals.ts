/**
 * Core Web Vitals from real page loads — FR-707, PR-01, PR-02, PR-12.
 *
 * Written here rather than taken from a library for the reason PR-03 gives: this runs on
 * every route, and every kilobyte on every route is a kilobyte on the route a first visitor
 * lands on over 3G. What it measures is the standard definitions, computed the standard way
 * from the entries the browser already records:
 *
 *   - **LCP**: the last `largest-contentful-paint` entry before the first input or the page
 *     being hidden, whichever comes first.
 *   - **CLS**: the largest *session window* of `layout-shift` entries without recent input —
 *     shifts at most a second apart, in a window at most five seconds long — which is the
 *     definition the 0.1 threshold of PR-02 is written against.
 *   - **INP**: the worst interaction, discounting one outlier per fifty interactions, from
 *     `event` entries grouped by `interactionId`.
 *   - **FCP** and **TTFB**: from the paint and navigation timing entries.
 *
 * Each is reported once, when the page is first hidden, which is the last moment a value
 * can still be sent and the moment after which it cannot change in any way the visitor saw.
 * A browser without an entry type (Safari has no `layout-shift`) reports nothing for that
 * metric rather than a zero, because a zero would read as a perfect score.
 */

import type { WebVitalMetric } from '@misterpdf/core';

export interface LayoutShift {
  readonly value: number;
  readonly startTime: number;
  readonly hadRecentInput: boolean;
}

/** The definition's window parameters, in milliseconds. Part of the metric, not tunables. */
const CLS_GAP_MS = 1_000;
const CLS_WINDOW_MS = 5_000;

/** CLS: the largest session window of shifts not caused by the visitor's own input. */
export function clsOf(shifts: readonly LayoutShift[]): number {
  let largest = 0;
  let current = 0;
  let windowStart = Number.NEGATIVE_INFINITY;
  let previous = Number.NEGATIVE_INFINITY;
  for (const shift of shifts) {
    if (shift.hadRecentInput) continue;
    const startsNew = shift.startTime - previous > CLS_GAP_MS || shift.startTime - windowStart > CLS_WINDOW_MS;
    if (startsNew) {
      current = 0;
      windowStart = shift.startTime;
    }
    current += shift.value;
    previous = shift.startTime;
    largest = Math.max(largest, current);
  }
  return largest;
}

/** One outlier is discounted for every this many interactions. Part of INP's definition. */
const INP_OUTLIERS_PER = 50;

/** INP from the longest duration of each interaction. `undefined` if there were none. */
export function inpOf(interactionDurations: readonly number[]): number | undefined {
  if (interactionDurations.length === 0) return undefined;
  const sorted = [...interactionDurations].sort((a, b) => b - a);
  const skip = Math.min(Math.floor(interactionDurations.length / INP_OUTLIERS_PER), sorted.length - 1);
  return sorted[skip];
}

/** The parts of the platform the observer needs, so it does nothing where they are absent. */
export interface VitalsEnvironment {
  readonly PerformanceObserver?: typeof PerformanceObserver;
  readonly performance?: Performance;
  readonly document?: Document;
}

type Report = (metric: WebVitalMetric, value: number) => void;

interface EventTimingEntry extends PerformanceEntry {
  readonly interactionId?: number;
}

/**
 * Observe this page's vitals and report each once, when the page is first hidden.
 *
 * Every observation is wrapped: an entry type the browser does not support throws from
 * `observe`, and that is a metric not reported rather than a page broken.
 */
export function observeWebVitals(environment: VitalsEnvironment, report: Report): void {
  const { PerformanceObserver: Observer, performance, document } = environment;
  if (Observer === undefined || document === undefined) return;

  let lcp: number | undefined;
  let lcpFinal = false;
  const shifts: LayoutShift[] = [];
  let clsSupported = false;
  const interactions = new Map<number, number>();

  const observe = (type: string, onEntries: (entries: readonly PerformanceEntry[]) => void, extra: object = {}): boolean => {
    try {
      const observer = new Observer((list) => onEntries(list.getEntries()));
      observer.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
      return true;
    } catch {
      return false;
    }
  };

  observe('largest-contentful-paint', (entries) => {
    if (lcpFinal) return;
    const last = entries[entries.length - 1];
    if (last !== undefined) lcp = last.startTime;
  });
  clsSupported = observe('layout-shift', (entries) => {
    for (const entry of entries) shifts.push(entry as unknown as LayoutShift);
  });
  // A 40ms threshold is the smallest the Event Timing API allows, and the one INP uses.
  observe(
    'event',
    (entries) => {
      for (const entry of entries as readonly EventTimingEntry[]) {
        const id = entry.interactionId;
        if (id === undefined || id === 0) continue;
        interactions.set(id, Math.max(interactions.get(id) ?? 0, entry.duration));
      }
    },
    { durationThreshold: 40 },
  );

  // LCP stops at the first input: after that, what paints is a response, not the page.
  const finaliseLcp = (): void => {
    lcpFinal = true;
  };
  for (const type of ['keydown', 'pointerdown']) document.addEventListener(type, finaliseLcp, { once: true, capture: true });

  let reported = false;
  const reportAll = (): void => {
    if (reported || document.visibilityState !== 'hidden') return;
    reported = true;
    try {
      if (lcp !== undefined) report('lcp', lcp);
      if (clsSupported) report('cls', clsOf(shifts));
      const inp = inpOf([...interactions.values()]);
      if (inp !== undefined) report('inp', inp);
      const fcp = performance?.getEntriesByName('first-contentful-paint')[0];
      if (fcp !== undefined) report('fcp', fcp.startTime);
      const navigation = performance?.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (navigation !== undefined && navigation.responseStart > 0) report('ttfb', navigation.responseStart);
    } catch {
      // FR-721: a page's measurements are not worth an error on it.
    }
  };
  document.addEventListener('visibilitychange', reportAll);
}
