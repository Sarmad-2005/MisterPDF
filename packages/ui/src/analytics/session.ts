/**
 * What the browser remembers about a visit, so that the server never has to — FR-705,
 * FR-706, FR-710, FR-711, FR-724.
 *
 * Three facts about the current visit: the route it landed on, the last tool route it was
 * on, and whether it has used a tool yet. They are kept in `sessionStorage`, which is
 * first-party, per tab, and gone when the tab closes; and they are kept **only where
 * consent allows**, because remembering a visit across page loads is the kind of storage
 * the ePrivacy rules are about. Without consent this module is never called.
 *
 * None of the three is ever sent as it is. They are turned into events that describe a
 * visit without identifying it: "a session began on merge from search", "a session went
 * from merge to compress", "a session that landed on merge used a tool". The server gets
 * pairs and counts, and has nothing to join them on.
 */

import type { AnalyticsEvent, RegisteredToolId, RouteId, TrafficChannel } from '@misterpdf/core';
import { isToolId, ROUTE_IDS, isOneOf } from '@misterpdf/core';

/** The part of `Storage` this module uses. */
export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The storage key. A name, not a tunable. */
export const SESSION_STORAGE_KEY = 'misterpdf.analytics-session';

interface VisitState {
  readonly landing: RouteId;
  readonly lastTool?: RegisteredToolId;
  readonly toolUsed: boolean;
}

function readState(storage: SessionStorageLike): VisitState | undefined {
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (raw === null) return undefined;
    const value = JSON.parse(raw) as { landing?: unknown; lastTool?: unknown; toolUsed?: unknown };
    if (!isOneOf(ROUTE_IDS, value.landing)) return undefined;
    const lastTool = typeof value.lastTool === 'string' && isToolId(value.lastTool) ? value.lastTool : undefined;
    return { landing: value.landing, toolUsed: value.toolUsed === true, ...(lastTool === undefined ? {} : { lastTool }) };
  } catch {
    return undefined;
  }
}

function writeState(storage: SessionStorageLike, state: VisitState): void {
  try {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or disabled: the visit is measured as a series of landings instead.
  }
}

/**
 * A page was viewed. The events it implies: a session start on the first page of a visit,
 * a navigation when the visitor moves from one tool's route to another's.
 *
 * `channel` is a function so that the referrer is read only on a session's first page, the
 * one page where it says where the visit came from.
 */
export function pageViewed(
  storage: SessionStorageLike,
  route: RouteId,
  channel: () => TrafficChannel,
): readonly AnalyticsEvent[] {
  const state = readState(storage);
  const tool = route !== 'home' && route !== 'other' ? route : undefined;

  if (state === undefined) {
    writeState(storage, { landing: route, toolUsed: false, ...(tool === undefined ? {} : { lastTool: tool }) });
    return [{ type: 'session-start', channel: channel(), landing: route }];
  }

  const events: AnalyticsEvent[] = [];
  if (tool !== undefined && state.lastTool !== undefined && state.lastTool !== tool) {
    events.push({ type: 'tool-navigation', from: state.lastTool, to: tool });
  }
  writeState(storage, { ...state, ...(tool === undefined ? {} : { lastTool: tool }) });
  return events;
}

/**
 * A run completed. The funnel's first step, once per visit, attributed to the route the
 * visit landed on (FR-710, FR-711).
 */
export function toolUsed(storage: SessionStorageLike): readonly AnalyticsEvent[] {
  const state = readState(storage);
  if (state === undefined || state.toolUsed) return [];
  writeState(storage, { ...state, toolUsed: true });
  return [{ type: 'funnel', step: 'tool-used', firstRoute: state.landing }];
}

/**
 * The route the visit landed on, for the services that record the funnel's later steps: a
 * registration form sends this with the registration, so the account service can attribute
 * it (FR-711) without any identifier linking the two.
 */
export function landingRoute(storage: SessionStorageLike): RouteId | undefined {
  return readState(storage)?.landing;
}
