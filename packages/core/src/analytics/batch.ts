/**
 * A batch of browser events, and the decoder the server reads it with — FR-704, FR-720.
 *
 * The types in `events.ts` bind code this repository compiled. They do not bind a request:
 * anybody can post a batch with a file name in the `tool` field. So the ingestion route
 * decodes every batch against the same lists the types were derived from, and an event that
 * is not exactly one of the shapes below — an unlisted literal, a string where a number
 * goes, a number out of any plausible range, or *a property the shape does not have* — is
 * dropped whole. The last rule is the one that matters for FR-720: a decoder that ignored
 * unknown properties would store them, and the property a buggy collector adds in good faith
 * is the one with the document title in it.
 *
 * The decoder returns only what it built itself, field by field, from values it checked.
 * Nothing from the request is passed through by reference.
 */

import { ERROR_TAXONOMY, type AnalyticsFailureClass, type ApiErrorCode } from '../errors/taxonomy.js';
import type { ToolTier } from '../registry/tools.js';
import {
  BROWSER_EVENT_TYPES,
  BROWSER_FUNNEL_STEPS,
  type AnalyticsEvent,
  type ToolRunOutcomeKind,
} from './events.js';
import {
  BROWSER_FAMILIES,
  CONNECTION_CLASSES,
  DEVICE_CLASSES,
  FUNNEL_STEPS,
  ROUTE_IDS,
  SIZE_BANDS,
  TRAFFIC_CHANNELS,
  WEB_VITAL_METRICS,
  isOneOf,
  isToolId,
  type BrowserFamily,
  type ConnectionClass,
  type DeviceClass,
} from './vocabulary.js';

/**
 * The device a batch was collected on — FR-704, derived in the browser.
 *
 * On the batch rather than on each event, and only where consent allows: without consent a
 * batch carries no context at all (FR-723).
 */
export interface ClientContext {
  readonly device: DeviceClass;
  readonly browser: BrowserFamily;
  readonly connection: ConnectionClass;
}

/** What a collector sends. `v` is the wire version, so a change to this shape is explicit. */
export interface AnalyticsBatch {
  readonly v: 1;
  readonly context?: ClientContext;
  readonly events: readonly AnalyticsEvent[];
}

export const BATCH_VERSION = 1;

/**
 * Where a batch is posted, on the API's origin. Part of the contract between the collector
 * and the ingestion route, so both read it from here rather than agreeing by coincidence.
 */
export const ANALYTICS_INGEST_PATH = '/v1/analytics/events';

export interface DecodedBatch {
  readonly context: ClientContext | undefined;
  readonly events: readonly AnalyticsEvent[];
  /** Events dropped for not being exactly a known shape. Counted, never stored. */
  readonly rejected: number;
}

/**
 * Plausibility ceilings. Not product limits — nothing is refused to a user by them — but the
 * point past which a value is not a measurement of anything and is dropped.
 */
const MAX_COUNT = 100_000;
/** A day. A run longer than that is a tab left open, not a duration. */
const MAX_DURATION_MS = 86_400_000;
/** Ten minutes: the longest a page-load timing can be and still describe a page load. */
const MAX_TIMING_MS = 600_000;
/** CLS is a sum of shift fractions; anything near this is a broken page, not a score. */
const MAX_CLS = 100;

const TOOL_TIERS: readonly ToolTier[] = ['client', 'server', 'ai'];
const OUTCOMES: readonly ToolRunOutcomeKind[] = ['completed', 'aborted', 'failed'];
const FAILURE_CLASSES: readonly AnalyticsFailureClass[] = [
  ...new Set(Object.values(ERROR_TAXONOMY).map((entry) => entry.analytics)),
];
const FAILURE_CODES: readonly ApiErrorCode[] = Object.values(ERROR_TAXONOMY).map((entry) => entry.code);

type Fields = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Has `value` exactly these keys, the optional ones allowed to be absent? */
function hasExactKeys(value: Fields, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(value);
  if (!required.every((key) => keys.includes(key))) return false;
  return keys.every((key) => required.includes(key) || optional.includes(key));
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNT;

const isBoundedNumber = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;

function decodeEvent(value: unknown): AnalyticsEvent | undefined {
  if (!isRecord(value)) return undefined;
  const type = value['type'];
  if (typeof type !== 'string' || !BROWSER_EVENT_TYPES.has(type as AnalyticsEvent['type'])) return undefined;

  switch (type) {
    case 'tool-started': {
      if (!hasExactKeys(value, ['type', 'tool', 'tier', 'inputCount', 'inputSizeBand'])) return undefined;
      const { tool, tier, inputCount, inputSizeBand } = value;
      if (typeof tool !== 'string' || !isToolId(tool)) return undefined;
      if (!isOneOf(TOOL_TIERS, tier) || !isCount(inputCount) || !isOneOf(SIZE_BANDS, inputSizeBand)) return undefined;
      return { type, tool, tier, inputCount, inputSizeBand };
    }
    case 'tool-run': {
      const required = ['type', 'tool', 'tier', 'outcome', 'inputCount', 'outputCount', 'inputSizeBand', 'durationMs'];
      if (!hasExactKeys(value, required, ['failureClass', 'failureCode'])) return undefined;
      const { tool, tier, outcome, inputCount, outputCount, inputSizeBand, durationMs } = value;
      if (typeof tool !== 'string' || !isToolId(tool)) return undefined;
      if (!isOneOf(TOOL_TIERS, tier) || !isOneOf(OUTCOMES, outcome)) return undefined;
      if (!isCount(inputCount) || !isCount(outputCount) || !isOneOf(SIZE_BANDS, inputSizeBand)) return undefined;
      if (!isBoundedNumber(durationMs, MAX_DURATION_MS)) return undefined;
      const base = { type, tool, tier, outcome, inputCount, outputCount, inputSizeBand, durationMs: Math.round(durationMs) } as const;
      if (outcome !== 'failed') {
        // A failure class on a run that did not fail is not a shape this decoder knows.
        return 'failureClass' in value || 'failureCode' in value ? undefined : base;
      }
      const { failureClass, failureCode } = value;
      if (!isOneOf(FAILURE_CLASSES, failureClass) || !isOneOf(FAILURE_CODES, failureCode)) return undefined;
      return { ...base, failureClass, failureCode };
    }
    case 'session-start': {
      if (!hasExactKeys(value, ['type', 'channel', 'landing'])) return undefined;
      const { channel, landing } = value;
      if (!isOneOf(TRAFFIC_CHANNELS, channel) || !isOneOf(ROUTE_IDS, landing)) return undefined;
      return { type, channel, landing };
    }
    case 'tool-navigation': {
      if (!hasExactKeys(value, ['type', 'from', 'to'])) return undefined;
      const { from, to } = value;
      if (typeof from !== 'string' || !isToolId(from) || typeof to !== 'string' || !isToolId(to)) return undefined;
      return from === to ? undefined : { type, from, to };
    }
    case 'web-vital': {
      if (!hasExactKeys(value, ['type', 'route', 'metric', 'value'])) return undefined;
      const { route, metric } = value;
      const measured = value['value'];
      if (!isOneOf(ROUTE_IDS, route) || !isOneOf(WEB_VITAL_METRICS, metric)) return undefined;
      if (!isBoundedNumber(measured, metric === 'cls' ? MAX_CLS : MAX_TIMING_MS)) return undefined;
      return { type, route, metric, value: measured };
    }
    case 'funnel': {
      if (!hasExactKeys(value, ['type', 'step', 'firstRoute'])) return undefined;
      const { step, firstRoute } = value;
      if (!isOneOf(FUNNEL_STEPS, step) || !BROWSER_FUNNEL_STEPS.has(step)) return undefined;
      if (!isOneOf(ROUTE_IDS, firstRoute)) return undefined;
      return { type, step, firstRoute };
    }
    default:
      return undefined;
  }
}

function decodeContext(value: unknown): ClientContext | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['device', 'browser', 'connection'])) return undefined;
  const { device, browser, connection } = value;
  if (!isOneOf(DEVICE_CLASSES, device) || !isOneOf(BROWSER_FAMILIES, browser) || !isOneOf(CONNECTION_CLASSES, connection)) {
    return undefined;
  }
  return { device, browser, connection };
}

/**
 * Decode a batch a browser sent.
 *
 * `undefined` for anything that is not a batch at all, or carries more than `maxEvents`
 * events: a collector that follows its configuration never sends more, so a batch that does
 * is not from one. A context that does not decode is dropped and the events kept, since the
 * events are the measurement and the context only segments it.
 */
export function decodeBatch(value: unknown, maxEvents: number): DecodedBatch | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['v', 'events'], ['context'])) return undefined;
  if (value['v'] !== BATCH_VERSION) return undefined;
  const raw = value['events'];
  if (!Array.isArray(raw) || raw.length > maxEvents) return undefined;

  const events: AnalyticsEvent[] = [];
  for (const entry of raw as readonly unknown[]) {
    const event = decodeEvent(entry);
    if (event !== undefined) events.push(event);
  }
  return {
    context: 'context' in value ? decodeContext(value['context']) : undefined,
    events,
    rejected: raw.length - events.length,
  };
}
