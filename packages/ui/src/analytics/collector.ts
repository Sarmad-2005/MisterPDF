/**
 * The browser's analytics collector — FR-721, FR-722, FR-723, FR-724.
 *
 * Takes events from the sink every island is handed, batches them, and hands each batch to a
 * transport that is fired and forgotten. Four requirements shape every line of it:
 *
 * **FR-721: it never blocks or delays an operation.** `sink` does an array push and at most
 * schedules a timer. It never awaits, never throws — the whole body is inside a `try` — and
 * never sends on the caller's turn of the event loop except when a batch is full, and even
 * then the transport is called and not waited for. A transport that rejects is caught where
 * it rejects; one that throws synchronously is caught here. Nothing it does can reach the
 * run it is measuring.
 *
 * **FR-723: consent.** Where consent is required and has not been given, an event that is
 * not essential is *dropped* at the sink, not queued for later. A queue of events waiting to
 * be sent on consent is a record of the visit kept before consent, which is the thing being
 * withheld. The check is made again at flush, so an event queued while consent was given
 * and withdrawn before the flush is dropped too. And the context — device, browser,
 * connection — is attached only while consent allows, so an essential event sent without it
 * is a bare count.
 *
 * **FR-722 and FR-724: no cookies, no identifier.** Nothing here reads or writes a cookie,
 * and a batch carries no identifier of any kind: no session id, no device id, no sequence
 * number. The server cannot tell two batches from one visitor apart from two batches from
 * two visitors, which is the strongest form of "not linkable to a natural person" there is.
 * FR-706's "within a session" is answered by the browser sending pairs (`session.ts`), not
 * by the server reassembling sessions.
 *
 * **No retries.** A batch that fails to send is lost. Retrying means holding events across
 * failures, and holding them across a page load means storage; the measurement is not worth
 * either, and a collector that retries is one that can build an unbounded queue on a phone
 * with no signal.
 */

import {
  BATCH_VERSION,
  isEssential,
  type AnalyticsBatch,
  type AnalyticsEvent,
  type ClientContext,
  type ToolAnalytics,
} from '@misterpdf/core';

import type { ConsentState } from './consent.js';
import { consentAllows } from './consent.js';

/** Sends one serialised batch. May return a promise; it is never awaited. */
export type AnalyticsTransport = (body: string) => unknown;

export interface CollectorSettings {
  /** The most events one batch carries; a full batch is sent at once. */
  readonly maxBatchEvents: number;
  /** How long an event may wait for others before its batch is sent anyway. */
  readonly flushIntervalMs: number;
}

export interface CollectorDependencies {
  readonly transport: AnalyticsTransport;
  /** The consent state now. Read on every event and every flush, never cached. */
  readonly consent: () => ConsentState;
  /** The device context, derived at collection time (FR-704). Only called when consent allows. */
  readonly context: () => ClientContext;
  /** `setTimeout`, unless a test says otherwise. Returns a cancel function. */
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
}

export interface Collector {
  /** What islands are handed. Never throws, never blocks. */
  readonly sink: ToolAnalytics;
  /** Send whatever is queued now — on `pagehide`, when there will be no later. */
  readonly flush: () => void;
}

const platformSchedule = (run: () => void, delayMs: number): (() => void) => {
  const handle = setTimeout(run, delayMs);
  return () => clearTimeout(handle);
};

/** Hand a body to the transport, and make sure nothing it does comes back. */
function fire(transport: AnalyticsTransport, body: string): void {
  try {
    const sent = transport(body);
    if (sent instanceof Promise) sent.catch(() => undefined);
  } catch {
    // FR-721. A measurement that could not be sent is a measurement lost, and that is all.
  }
}

export function createCollector(settings: CollectorSettings, dependencies: CollectorDependencies): Collector {
  const schedule = dependencies.schedule ?? platformSchedule;
  const queue: AnalyticsEvent[] = [];
  let cancelTimer: (() => void) | undefined;

  const allowed = (event: AnalyticsEvent, consent: ConsentState): boolean =>
    isEssential(event) || consentAllows(consent);

  const flush = (): void => {
    try {
      cancelTimer?.();
      cancelTimer = undefined;
      const consent = dependencies.consent();
      while (queue.length > 0) {
        const events = queue.splice(0, settings.maxBatchEvents).filter((event) => allowed(event, consent));
        if (events.length === 0) continue;
        const batch: AnalyticsBatch = consentAllows(consent)
          ? { v: BATCH_VERSION, context: dependencies.context(), events }
          : { v: BATCH_VERSION, events };
        fire(dependencies.transport, JSON.stringify(batch));
      }
    } catch {
      // FR-721.
      queue.length = 0;
    }
  };

  const sink: ToolAnalytics = (event) => {
    try {
      if (!allowed(event, dependencies.consent())) return;
      queue.push(event);
      if (queue.length >= settings.maxBatchEvents) {
        flush();
        return;
      }
      cancelTimer ??= schedule(() => {
        cancelTimer = undefined;
        flush();
      }, settings.flushIntervalMs);
    } catch {
      // FR-721.
    }
  };

  return { sink, flush };
}
