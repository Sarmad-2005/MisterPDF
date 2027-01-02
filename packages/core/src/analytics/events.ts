/**
 * Analytics events — FR-700 to FR-707, FR-710, FR-715, FR-720, FR-721, FR-723, INV-6.
 *
 * What the product reports about itself, and the seam a collector is connected to. P7 fixed
 * the shape of a tool run's event; P20 adds the rest of the product analytics and connects
 * a collector (`packages/ui/src/analytics`) and an ingestion service (`apps/api`).
 *
 * ## FR-720 and INV-6, as a type rather than a promise
 *
 * Analytics shall not record file names, file content, document metadata or any text
 * extracted from a document. Every event below is built from numbers and the enumerated
 * literals in `vocabulary.ts`, for the same reason `ErrorDetail` is: there is nowhere for a
 * file name to sit. Two checks hold that in place, exactly as they do for errors:
 *
 *   - `events.test.ts` runs every member of `AnalyticsEvent` through `ContainsForbidden`,
 *     so a field typed `string`, `unknown` or anything carrying bytes stops the build.
 *   - `report` takes its argument through `Safe<E>`, so a pre-built variable carrying an
 *     extra `content` or `name` property — which TypeScript's excess-property check would
 *     let through, since it only fires on literals — does not compile either.
 *
 * Note what is *not* excluded: counts, durations and size bands. How many documents a run
 * took and how long it ran are facts about the operation rather than the document, and
 * FR-712 needs them to divide revenue by operations.
 *
 * ## FR-721: collection shall not block or delay any processing operation
 *
 * `report` is synchronous and swallows whatever the sink does. A sink that wants to batch
 * or send does it on its own side, later; a hook that returned a promise would be a hook
 * somebody awaited, and the first one that did would put a network round trip in front of
 * a result.
 *
 * ## FR-723: essential and non-essential
 *
 * `ESSENTIAL_EVENT_TYPES` is the strictly necessary measurement a collector may send before
 * consent: per-tool counts of runs and how they ended, with no identifier, no device
 * context and nothing that links one run to another. It is what LOG-01 requires of the
 * service anyway. Everything else — where a visit came from, which tools it went on to, how
 * fast its pages painted, whether it converted — describes a visit rather than an
 * operation, and waits for consent where consent is required.
 */

import type { ToolError } from '../errors/create.js';
import type { Safe } from '../errors/forbidden.js';
import type { QuotaScope } from '../errors/kinds.js';
import { ERROR_TAXONOMY, type AnalyticsFailureClass, type ApiErrorCode } from '../errors/taxonomy.js';
import type { RegisteredToolId } from '../registry/ids.js';
import type { ToolTier } from '../registry/tools.js';
import type {
  FunnelStep,
  QuotaTier,
  RouteId,
  SizeBand,
  TrafficChannel,
  WebVitalMetric,
} from './vocabulary.js';

/**
 * How a run ended.
 *
 * Cancellation is one of the three and is not a failure: a run the user stopped did what it
 * was told, and counting it as a failure would put it in the taxonomy that drives
 * prioritisation (FR-703) alongside documents that could not be read. It is counted
 * separately — a tool people habitually cancel is too slow or doing the wrong thing.
 */
export type ToolRunOutcomeKind = 'completed' | 'aborted' | 'failed';

/**
 * A run began — FR-700's "started".
 *
 * Its own event rather than inferred from the outcomes, because the runs that never report
 * an outcome are the ones worth knowing about: a tab the browser killed for memory on a
 * mid-range phone (HW-02) sends a start and nothing else, and started minus ended is how
 * many of those there were.
 */
export interface ToolStartedEvent {
  readonly type: 'tool-started';
  /**
   * `RegisteredToolId`, not the open `ToolId` a tool module declares: `ToolId` is a bare
   * `string`, so a field holding one is a field a file name fits in.
   */
  readonly tool: RegisteredToolId;
  readonly tier: ToolTier;
  readonly inputCount: number;
  /** FR-702: the combined input size, as a band. */
  readonly inputSizeBand: SizeBand;
}

/** A run ended — FR-700, FR-701, FR-702, FR-703. */
export interface ToolRunEvent {
  readonly type: 'tool-run';
  readonly tool: RegisteredToolId;
  readonly tier: ToolTier;
  readonly outcome: ToolRunOutcomeKind;
  /** Documents in. Not their names, their sizes or anything about them. */
  readonly inputCount: number;
  /** Documents out. Zero for a run that did not finish. */
  readonly outputCount: number;
  readonly inputSizeBand: SizeBand;
  /**
   * Wall-clock milliseconds from the start of the run to its outcome, reading included —
   * measured where the user experiences it, which is what PR-06 is written against.
   */
  readonly durationMs: number;
  /** The failure taxonomy class, for a failed run (FR-703). */
  readonly failureClass?: AnalyticsFailureClass;
  /**
   * The stable API code, for a failed run: the class groups kinds, and the code is what
   * tells an invalid range from an oversized file when a spike in `user_input` needs
   * explaining. Stable by CI-06, so a series built on it survives.
   */
  readonly failureCode?: ApiErrorCode;
}

/** A visit began — FR-705. Sent once per browser session, where consent allows. */
export interface SessionStartEvent {
  readonly type: 'session-start';
  readonly channel: TrafficChannel;
  readonly landing: RouteId;
}

/**
 * The visitor moved from one tool's route to another's in the same session — FR-706.
 *
 * A pair rather than a session identifier and a sequence: "merge, then compress" is what
 * FR-706 asks for, and a pair answers it without anything on the server that could put a
 * visit back together.
 */
export interface ToolNavigationEvent {
  readonly type: 'tool-navigation';
  readonly from: RegisteredToolId;
  readonly to: RegisteredToolId;
}

/**
 * A Core Web Vital from a real page load — FR-707.
 *
 * Milliseconds for the timings; a unitless score for CLS. Segmented by device class through
 * the batch's context rather than by a field here, so that the segmentation is withheld with
 * the rest of the context where consent is not given.
 */
export interface WebVitalEvent {
  readonly type: 'web-vital';
  readonly route: RouteId;
  readonly metric: WebVitalMetric;
  readonly value: number;
}

/**
 * A step of the conversion funnel — FR-710, FR-711.
 *
 * `firstRoute` is the first route of the session the step happened in, which is FR-711's
 * attribution. For `tool-used` the browser knows it. For the server's steps, the service
 * that records a registration is handed it by the page that submitted the registration.
 */
export interface FunnelEvent {
  readonly type: 'funnel';
  readonly step: FunnelStep;
  readonly firstRoute: RouteId;
}

/** An allowance ran out — FR-715. Recorded by the service that refused the request. */
export interface QuotaExhaustedEvent {
  readonly type: 'quota-exhausted';
  readonly tier: QuotaTier;
  readonly scope: QuotaScope;
}

/** Everything analytics records about the product's use. */
export type AnalyticsEvent =
  | ToolStartedEvent
  | ToolRunEvent
  | SessionStartEvent
  | ToolNavigationEvent
  | WebVitalEvent
  | FunnelEvent
  | QuotaExhaustedEvent;

export type AnalyticsEventType = AnalyticsEvent['type'];

/** Every event type, in one list, so the decoder and the store read the same one. */
export const ANALYTICS_EVENT_TYPES = [
  'tool-started',
  'tool-run',
  'session-start',
  'tool-navigation',
  'web-vital',
  'funnel',
  'quota-exhausted',
] as const satisfies readonly AnalyticsEventType[];

/**
 * The strictly necessary measurement — FR-723. See the heading.
 *
 * Sent without consent, and *without the context*: no device class, no browser family, no
 * connection class. A run counted without them is a run nobody can be singled out from.
 */
export const ESSENTIAL_EVENT_TYPES: ReadonlySet<AnalyticsEventType> = new Set<AnalyticsEventType>([
  'tool-started',
  'tool-run',
]);

export function isEssential(event: AnalyticsEvent): boolean {
  return ESSENTIAL_EVENT_TYPES.has(event.type);
}

/**
 * The events a browser may send. The others are facts only the server knows.
 *
 * A browser is not trusted to say a payment happened, so `quota-exhausted` — recorded by the
 * service that refused — and the funnel's server steps are refused at ingestion however
 * well-formed they are.
 */
export const BROWSER_EVENT_TYPES: ReadonlySet<AnalyticsEventType> = new Set<AnalyticsEventType>([
  'tool-started',
  'tool-run',
  'session-start',
  'tool-navigation',
  'web-vital',
  'funnel',
]);

/** The funnel step a browser can observe. The rest are recorded server-side. */
export const BROWSER_FUNNEL_STEPS: ReadonlySet<FunnelStep> = new Set<FunnelStep>(['tool-used']);

/**
 * Where events go.
 *
 * A function, not an interface with methods, because there is one thing to report and a
 * second method would be a second thing for a caller to think about.
 */
export type ToolAnalytics = (event: AnalyticsEvent) => void;

/**
 * The default sink: nothing is collected.
 *
 * Not `undefined`, so a caller has one shape to hold and no branch to write. Tests use it;
 * the islands are handed the collector, and `useToolRun` requires one so that no island can
 * forget to pass it.
 */
export const noAnalytics: ToolAnalytics = () => {
  // Deliberately empty.
};

/**
 * The analytics fields describing a failure.
 *
 * The mapping from a `ToolError` to what analytics records is the taxonomy's business and
 * not the caller's, and a caller assembling these by hand can put the kind where the class
 * belongs.
 */
export function failureFieldsOf(
  error: ToolError,
): Pick<ToolRunEvent, 'failureClass' | 'failureCode'> {
  const entry = ERROR_TAXONOMY[error.kind];
  return { failureClass: entry.analytics, failureCode: entry.code };
}

/**
 * Report an event, and never let reporting break the thing it is reporting on — FR-721.
 *
 * `E & Safe<E>` is FR-720's guard at the call site, the same device `createError` uses: if
 * the value passed carries a file name, file content, document metadata, a wide `string` or
 * an `unknown` at any depth — including in a property the event type does not declare —
 * the argument's type is `never` and the call does not compile.
 *
 * A sink that throws is swallowed: a user whose merge succeeded does not get an error
 * because a measurement did not. Nothing is logged about it either; the only thing such a
 * log line could carry is the sink's own message.
 */
export function report<E extends AnalyticsEvent>(analytics: ToolAnalytics, event: E & Safe<E>): void {
  try {
    analytics(event);
  } catch {
    // FR-721.
  }
}
