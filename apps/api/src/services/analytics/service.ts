/**
 * The analytics service — FR-700 to FR-715, FR-720, FR-725, INV-3, INV-6.
 *
 * Three ways in and one way out.
 *
 *   - **Ingestion** of browser batches (`ingest`), decoded by `decodeBatch` in
 *     `packages/core` and refused field by field if they are not exactly a known shape.
 *   - **Server events** (`record`), from the services that know things no browser can be
 *     trusted to say: a quota refused (FR-715), and later an account registered, a trial
 *     started, a payment taken (FR-710).
 *   - **The ledger** (`recordAdRevenue`, `recordAiUsage`, `recordSubscription`) — FR-712,
 *     FR-713, FR-714. These are the ingestion seams for surfaces that do not exist yet: the
 *     advertising network's reports, the Merchant of Record's webhooks and the AI tier's
 *     provider calls. Each is a typed function that refuses what it cannot account for, so
 *     that the integration that arrives later has exactly one thing to call and cannot get
 *     the units wrong.
 *   - **Reports**, read from the aggregates: runs and durations per tool (FR-700, FR-701),
 *     revenue per operation (FR-712), margin per account (FR-714), and a breakdown of any
 *     event type by its dimensions (FR-702 to FR-707, FR-710, FR-715).
 *
 * The sweep (`sweep`) rolls raw events into aggregates and deletes raw data past its
 * retention (FR-725). It runs on the server's timer, beside the job sweep, and depends on
 * nothing else happening.
 *
 * Nothing here throws into a caller that is doing something else. `record` is a
 * `ToolAnalytics` sink and is called through `report`, which swallows; `ingest` answers a
 * request whose only purpose is analytics, and its failure is that request's alone.
 */

import {
  AI_OPERATIONS,
  ANALYTICS_EVENT_TYPES,
  ROUTE_IDS,
  SUBSCRIPTION_CHANGES,
  asAccountRef,
  decodeBatch,
  isAmount,
  isOneOf,
  isoDayOf,
  parseIsoDay,
  type AccountRef,
  type AdRevenueRecord,
  type AiUsageRecord,
  type AnalyticsEvent,
  type ClientContext,
  type CurrencyCode,
  type RouteId,
  type SubscriptionRecord,
  type ToolAnalytics,
} from '@misterpdf/core';

import { RateLimiter, type Admission } from './limiter.js';
import { AnalyticsStore, NO_BUCKET, type AggregateRow } from './store.js';

export interface AnalyticsServiceSettings {
  /** The most events one browser batch may carry (`ANALYTICS_MAX_BATCH_EVENTS`). */
  readonly maxBatchEvents: number;
  /** How long raw events are kept, in calendar months. FR-725 sets the ceiling at 14. */
  readonly rawRetentionMonths: number;
  /** The one currency money is recorded and reported in (`ANALYTICS_REPORTING_CURRENCY`). */
  readonly reportingCurrency: CurrencyCode;
  /**
   * Batches one client may send a minute (`RATE_LIMIT_ANALYTICS_BATCHES_PER_MINUTE`). The
   * default; an operator setting in the store overrides it at runtime (DC-09).
   */
  readonly batchesPerClientPerMinute: number;
  /** The clock. The suites move it; nothing else does. */
  readonly now?: () => number;
}

export type LedgerRefusal = 'malformed' | 'currency';
export type LedgerResult = { readonly ok: true } | { readonly ok: false; readonly reason: LedgerRefusal };

export interface IngestResult {
  readonly accepted: number;
  readonly rejected: number;
}

export interface SweepResult {
  readonly rolledUp: number;
  readonly purged: number;
}

export interface Percentiles {
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

/** FR-700 and FR-701, per tool. */
export interface ToolSummary {
  readonly tool: string;
  readonly started: number;
  readonly completed: number;
  readonly failed: number;
  readonly aborted: number;
  /** Duration of completed runs, in milliseconds; absent when none completed. */
  readonly durationMs?: Percentiles;
}

/** FR-712, per route. */
export interface RevenuePerOperation {
  readonly route: RouteId;
  readonly impressions: number;
  readonly revenueMicros: number;
  /** Completed runs of the tool this route serves. Zero for `home` and `other`. */
  readonly completedOperations: number;
  /** Revenue divided by completed runs; `null` where there were none to divide by. */
  readonly revenuePerOperationMicros: number | null;
}

/** FR-714, per account. */
export interface AccountMargin {
  readonly account: AccountRef;
  readonly revenueMicros: number;
  readonly costMicros: number;
  readonly marginMicros: number;
  /** Margin as a share of revenue; `null` for an account that brought in nothing. */
  readonly marginRatio: number | null;
  readonly aiCalls: number;
}

export interface Breakdown {
  readonly dims: Readonly<Record<string, string | number>>;
  readonly count: number;
  /** For the events that carry a measurement: its percentiles. */
  readonly value?: Percentiles;
}

/** The operator setting that overrides the per-client batch limit (DC-09). */
export const BATCH_LIMIT_SETTING = 'analytics-batches-per-client-per-minute';
/** The same window `RATE_LIMIT_ANALYTICS_BATCHES_PER_MINUTE` is bounded to in `packages/config`. */
const BATCH_LIMIT_BOUNDS = { min: 1, max: 100_000 } as const;

/** The type the store keeps subscription changes under, beside the analytics events. */
const SUBSCRIPTION_TYPE = 'subscription-change';
/** A service period longer than ten years is not a subscription anybody sold. */
const MAX_SERVICE_PERIOD_DAYS = 3_660;
const MS_PER_DAY = 86_400_000; // config-exempt: unit conversion, not a tunable limit

/**
 * The measured field of each event type that carries one. Every other field is a
 * dimension. One place, so that ingestion and reporting agree on which is which.
 */
const MEASURE: Partial<Record<AnalyticsEvent['type'], string>> = {
  'tool-run': 'durationMs',
  'web-vital': 'value',
};

/**
 * Histogram buckets: ten per cent wide, over the value in thousandths so that CLS — a score
 * well under one — gets the same relative resolution as a duration in milliseconds.
 */
const BUCKET_GROWTH = Math.log(1.1);
const BUCKET_SCALE = 1_000;
const bucketOf = (_type: string, value: number): number =>
  Math.max(0, Math.floor(Math.log1p(Math.max(0, value) * BUCKET_SCALE) / BUCKET_GROWTH));
const edgeOf = (bucket: number): number => Math.expm1(bucket * BUCKET_GROWTH) / BUCKET_SCALE;
/** The middle of a bucket, as the value a percentile falling in it is reported as. */
const middleOf = (bucket: number): number => (edgeOf(bucket) + edgeOf(bucket + 1)) / 2;

function percentiles(histogram: ReadonlyMap<number, number>): Percentiles | undefined {
  const buckets = [...histogram.entries()].filter(([bucket]) => bucket !== NO_BUCKET).sort(([a], [b]) => a - b);
  const total = buckets.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return undefined;
  const at = (share: number): number => {
    const rank = Math.ceil(share * total);
    let seen = 0;
    for (const [bucket, count] of buckets) {
      seen += count;
      if (seen >= rank) return middleOf(bucket);
    }
    return middleOf(buckets[buckets.length - 1]?.[0] ?? 0);
  };
  const round = (value: number): number => Math.round(value * BUCKET_SCALE) / BUCKET_SCALE;
  return { p50: round(at(0.5)), p95: round(at(0.95)), p99: round(at(0.99)) };
}

/** An event's dimensions, as canonical JSON: keys sorted, the measured field left out. */
function dimensionsOf(event: AnalyticsEvent, context: ClientContext | undefined): { dims: string; value: number | null } {
  const measure = MEASURE[event.type];
  const fields: Record<string, string | number> = {};
  let value: number | null = null;
  for (const [key, field] of Object.entries(event) as [string, string | number][]) {
    if (key === 'type') continue;
    if (key === measure && typeof field === 'number') value = field;
    else fields[key] = field;
  }
  if (context !== undefined) Object.assign(fields, context);
  const sorted = Object.fromEntries(Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { dims: JSON.stringify(sorted), value };
}

const parseDims = (dims: string): Record<string, string | number> => JSON.parse(dims) as Record<string, string | number>;

/** The first day kept after `months` of retention, counted back from `now`. */
function retentionCutoff(now: number, months: number): string {
  const date = new Date(now);
  date.setUTCMonth(date.getUTCMonth() - months);
  return isoDayOf(date.getTime());
}

export class AnalyticsService {
  private readonly store: AnalyticsStore;
  private readonly now: () => number;
  private readonly limiter = new RateLimiter();

  constructor(
    storeFile: string,
    private readonly settings: AnalyticsServiceSettings,
  ) {
    this.store = new AnalyticsStore(storeFile);
    this.now = settings.now ?? Date.now;
  }

  close(): void {
    this.store.close();
  }

  private today(): string {
    return isoDayOf(this.now());
  }

  // ---- in -------------------------------------------------------------------------------

  /**
   * May `client` send a batch now? Asked before the body is read, so a flood costs a map
   * lookup per request and not a parse. `client` is the unit `clientUnit` reduces an address
   * to; it is held in memory for as long as the client is sending and never stored.
   */
  admit(client: string): Admission {
    return this.limiter.admit(client, this.batchLimit(), this.now());
  }

  /** The per-client batch limit in force: the operator's setting, or the configured default. */
  batchLimit(): number {
    return this.store.setting(BATCH_LIMIT_SETTING) ?? this.settings.batchesPerClientPerMinute;
  }

  /**
   * Set the per-client batch limit, or with `undefined` return to the configured default.
   * Held from the next request in every process that opens this store, with no restart.
   */
  setBatchLimit(value: number | undefined): { readonly ok: true; readonly value: number } | { readonly ok: false } {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < BATCH_LIMIT_BOUNDS.min || value > BATCH_LIMIT_BOUNDS.max)) {
      return { ok: false };
    }
    this.store.setSetting(BATCH_LIMIT_SETTING, value);
    return { ok: true, value: this.batchLimit() };
  }

  /**
   * A batch from a browser. `undefined` when it is not a batch at all; otherwise how many of
   * its events were kept and how many dropped. Stamped with the day it arrived, never with a
   * time the browser claims.
   */
  ingest(body: unknown): IngestResult | undefined {
    const decoded = decodeBatch(body, this.settings.maxBatchEvents);
    if (decoded === undefined) return undefined;
    this.store.insertEvents(
      this.today(),
      decoded.events.map((event) => ({ type: event.type, ...dimensionsOf(event, decoded.context) })),
    );
    return { accepted: decoded.events.length, rejected: decoded.rejected };
  }

  /**
   * A server-side event — FR-715, and the funnel's server steps (FR-710).
   *
   * A `ToolAnalytics` sink, so that a service records through `report` and cannot be failed
   * by it. Server events carry no client context: the request that caused one came from a
   * browser whose device class the server has no business deriving.
   */
  readonly record: ToolAnalytics = (event) => {
    this.store.insertEvents(this.today(), [{ type: event.type, ...dimensionsOf(event, undefined) }]);
  };

  /**
   * Advertising revenue as the network reported it — FR-712.
   *
   * Rows for the same route and day are summed first — a report lists a page once per URL
   * variant, and all of them are the route — and each (day, route) then *replaces* what was
   * there, because a network revises its figures and a second import of a day is the
   * revision, not more revenue. All or nothing: one bad row refuses the import.
   */
  recordAdRevenue(rows: readonly AdRevenueRecord[]): LedgerResult {
    const totals = new Map<string, { day: string; route: string; impressions: number; revenueMicros: number }>();
    for (const row of rows) {
      if (parseIsoDay(row.day) === undefined || !isOneOf(ROUTE_IDS, row.route)) return { ok: false, reason: 'malformed' };
      if (!isAmount(row.impressions) || !isAmount(row.revenueMicros)) return { ok: false, reason: 'malformed' };
      if (row.currency !== this.settings.reportingCurrency) return { ok: false, reason: 'currency' };
      const key = `${row.day} ${row.route}`;
      const entry = totals.get(key);
      if (entry === undefined) totals.set(key, { day: row.day, route: row.route, impressions: row.impressions, revenueMicros: row.revenueMicros });
      else {
        entry.impressions += row.impressions;
        entry.revenueMicros += row.revenueMicros;
      }
    }
    this.store.replaceAdRevenue([...totals.values()].map((row) => ({ ...row, currency: this.settings.reportingCurrency })));
    return { ok: true };
  }

  /** The metered cost of one AI call — FR-714, FR-307. Added to the account's day. */
  recordAiUsage(record: AiUsageRecord): LedgerResult {
    if (parseIsoDay(record.day) === undefined || asAccountRef(record.account) === undefined) return { ok: false, reason: 'malformed' };
    if (!isOneOf(AI_OPERATIONS, record.operation)) return { ok: false, reason: 'malformed' };
    const counts = [record.pages, record.inputTokens, record.outputTokens, record.costMicros];
    if (!counts.every(isAmount)) return { ok: false, reason: 'malformed' };
    if (record.currency !== this.settings.reportingCurrency) return { ok: false, reason: 'currency' };
    this.store.addAiUsage({ ...record, currency: this.settings.reportingCurrency });
    return { ok: true };
  }

  /**
   * A subscription lifecycle event — FR-713 — and the revenue it brings, for FR-714.
   *
   * The amount is spread evenly over the days it pays for, starting on the day of the
   * event, in whole micro-units with the remainder on the first day so the parts sum to the
   * amount exactly. An annual renewal therefore counts one three-hundred-and-sixty-fifth of
   * its value on each day of the year it buys, and a month's margin counts the month's share.
   */
  recordSubscription(record: SubscriptionRecord): LedgerResult {
    const day = parseIsoDay(record.day);
    if (day === undefined || asAccountRef(record.account) === undefined) return { ok: false, reason: 'malformed' };
    if (!isOneOf(SUBSCRIPTION_CHANGES, record.change)) return { ok: false, reason: 'malformed' };
    if (!isAmount(record.amountMicros) || !isAmount(record.servicePeriodDays)) return { ok: false, reason: 'malformed' };
    if (record.servicePeriodDays > MAX_SERVICE_PERIOD_DAYS) return { ok: false, reason: 'malformed' };
    if (record.currency !== this.settings.reportingCurrency) return { ok: false, reason: 'currency' };

    const revenue: [string, number][] = [];
    if (record.amountMicros > 0) {
      const days = Math.max(1, record.servicePeriodDays);
      const share = Math.floor(record.amountMicros / days);
      const start = Date.parse(`${day}T00:00:00Z`);
      for (let index = 0; index < days; index += 1) {
        const micros = index === 0 ? record.amountMicros - share * (days - 1) : share;
        if (micros > 0) revenue.push([isoDayOf(start + index * MS_PER_DAY), micros]);
      }
    }
    this.store.addSubscription({ ...record, currency: this.settings.reportingCurrency }, revenue);
    // The lifecycle count outlives the raw record, as every other count does (FR-725).
    this.store.insertEvents(day, [{ type: SUBSCRIPTION_TYPE, dims: JSON.stringify({ change: record.change }), value: null }]);
    return { ok: true };
  }

  /** FR-407: an account deleted takes its revenue and cost rows with it. */
  forgetAccount(account: AccountRef): number {
    return this.store.forgetAccount(account);
  }

  // ---- retention ------------------------------------------------------------------------

  /**
   * Roll raw events into aggregates, then delete raw data past retention — FR-725.
   *
   * In that order, so a day is always aggregated before it can be deleted. Days that are
   * over are rolled up once and for good; the current day is rolled up on every sweep, so
   * that the reports are never more than a sweep behind.
   */
  sweep(): SweepResult {
    const today = this.today();
    const days = this.store.daysToRollUp();
    for (const day of days) this.store.rollUp(day, bucketOf, day < today);
    const purged = this.store.deleteRawBefore(retentionCutoff(this.now(), this.settings.rawRetentionMonths));
    return { rolledUp: days.length, purged };
  }

  // ---- out ------------------------------------------------------------------------------

  /** Every aggregate row of one type in a window, with its dimensions parsed. */
  private rows(type: string, from: string, to: string): (AggregateRow & { fields: Record<string, string | number> })[] {
    return this.store.aggregates(type, from, to).map((row) => ({ ...row, fields: parseDims(row.dims) }));
  }

  /** FR-700 and FR-701: runs started and ended per tool, and how long completed runs took. */
  toolSummary(from: string, to: string): ToolSummary[] {
    const tools = new Map<string, { started: number; completed: number; failed: number; aborted: number; durations: Map<number, number> }>();
    const entry = (tool: string) => {
      let found = tools.get(tool);
      if (found === undefined) {
        found = { started: 0, completed: 0, failed: 0, aborted: 0, durations: new Map() };
        tools.set(tool, found);
      }
      return found;
    };
    for (const row of this.rows('tool-started', from, to)) entry(String(row.fields['tool'])).started += row.count;
    for (const row of this.rows('tool-run', from, to)) {
      const tool = entry(String(row.fields['tool']));
      const outcome = row.fields['outcome'];
      if (outcome === 'completed') {
        tool.completed += row.count;
        tool.durations.set(row.bucket, (tool.durations.get(row.bucket) ?? 0) + row.count);
      } else if (outcome === 'failed') tool.failed += row.count;
      else if (outcome === 'aborted') tool.aborted += row.count;
    }
    return [...tools.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([tool, { durations, ...counts }]) => {
        const durationMs = percentiles(durations);
        return { tool, ...counts, ...(durationMs === undefined ? {} : { durationMs }) };
      });
  }

  /**
   * FR-712: advertising revenue per route, divided by the operations completed on it.
   *
   * A route is a tool's page, so the operations are that tool's completed runs over the
   * same days. Revenue on the home page and on pages that are not tools has no operation to
   * divide by, and is reported as it is rather than spread over tools it did not come from.
   */
  revenuePerOperation(from: string, to: string): RevenuePerOperation[] {
    const completed = new Map<string, number>();
    for (const row of this.rows('tool-run', from, to)) {
      if (row.fields['outcome'] !== 'completed') continue;
      const tool = String(row.fields['tool']);
      completed.set(tool, (completed.get(tool) ?? 0) + row.count);
    }
    const revenue = new Map(this.store.adRevenue(from, to).map((row) => [row.route, row]));
    const routes = new Set<string>([...revenue.keys(), ...completed.keys()]);
    return [...routes]
      .filter((route): route is RouteId => isOneOf(ROUTE_IDS, route))
      .sort()
      .map((route) => {
        const earned = revenue.get(route);
        const operations = completed.get(route) ?? 0;
        const revenueMicros = earned?.revenueMicros ?? 0;
        return {
          route,
          impressions: earned?.impressions ?? 0,
          revenueMicros,
          completedOperations: operations,
          revenuePerOperationMicros: operations === 0 ? null : Math.round(revenueMicros / operations),
        };
      });
  }

  /** FR-714: revenue, AI cost and gross margin per account over a window. */
  marginPerAccount(from: string, to: string): AccountMargin[] {
    return this.store.accountTotals(from, to).flatMap((row) => {
      const account = asAccountRef(row.account);
      if (account === undefined) return [];
      const marginMicros = row.revenueMicros - row.costMicros;
      return [
        {
          account,
          revenueMicros: row.revenueMicros,
          costMicros: row.costMicros,
          marginMicros,
          marginRatio: row.revenueMicros === 0 ? null : marginMicros / row.revenueMicros,
          aiCalls: row.aiCalls,
        },
      ];
    });
  }

  /**
   * Any event type by its dimensions — FR-702 to FR-707, FR-710, FR-713, FR-715.
   *
   * `by` names the dimensions to group on; every other dimension is summed over. Size bands
   * per tool are `breakdown('tool-started', …, ['tool', 'inputSizeBand'])`; Core Web Vitals by
   * route and device are `breakdown('web-vital', …, ['route', 'metric', 'device'])`, with
   * percentiles; free against paid quota exhaustion is `breakdown('quota-exhausted', …, ['tier'])`.
   */
  breakdown(type: BreakdownType, from: string, to: string, by: readonly string[]): Breakdown[] {
    const groups = new Map<string, { dims: Record<string, string | number>; count: number; histogram: Map<number, number> }>();
    for (const row of this.rows(type, from, to)) {
      const dims = Object.fromEntries(by.map((key) => [key, row.fields[key] ?? 'none']));
      const key = JSON.stringify(dims);
      let group = groups.get(key);
      if (group === undefined) {
        group = { dims, count: 0, histogram: new Map() };
        groups.set(key, group);
      }
      group.count += row.count;
      group.histogram.set(row.bucket, (group.histogram.get(row.bucket) ?? 0) + row.count);
    }
    return [...groups.values()]
      .sort((a, b) => b.count - a.count)
      .map(({ dims, count, histogram }) => {
        const value = percentiles(histogram);
        return { dims, count, ...(value === undefined ? {} : { value }) };
      });
  }
}

/** What `breakdown` can be asked about: every analytics event type, and subscription changes. */
export type BreakdownType = AnalyticsEvent['type'] | typeof SUBSCRIPTION_TYPE;
export const BREAKDOWN_TYPES: readonly BreakdownType[] = [...ANALYTICS_EVENT_TYPES, SUBSCRIPTION_TYPE];
