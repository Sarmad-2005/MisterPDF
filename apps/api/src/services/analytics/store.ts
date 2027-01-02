/**
 * The analytics store — FR-700 to FR-715, FR-720, FR-725, DC-08.
 *
 * One SQLite file of its own, apart from the job store: the two have different retention,
 * different readers and different reasons to exist, and a deployment that wants analytics
 * on a separate disk — or off entirely — should not have to move the queue to get it.
 *
 * ## Raw and aggregate (FR-725)
 *
 * `events` is the raw table: one row per event as it was decoded, stamped with the day it
 * arrived. It is kept for at most the configured retention (14 months by FR-725) and then
 * deleted, whatever else has happened. `aggregates` is what survives: per day, per event
 * type, per combination of dimensions, a count — and for the events that carry a
 * measurement, a histogram of it in logarithmic buckets, which is what the percentiles of
 * FR-701 and FR-707 are read from once the raw rows are gone. Aggregates are kept
 * indefinitely, as FR-725 allows.
 *
 * The histogram's resolution is ten per cent: a percentile read from it is within one
 * bucket of the exact figure, which is finer than any decision it informs.
 *
 * ## The ledger (FR-712 to FR-714)
 *
 * Three further tables hold money. `ad_revenue_daily` is already an aggregate as the
 * advertising network reports it — one figure per route per day — and is kept indefinitely.
 * `account_daily` is revenue and AI cost per account per day, summed as records arrive;
 * individual AI calls are never stored, because margin per account needs only the sums.
 * `subscription_events` is the raw lifecycle record, subject to the same retention as
 * `events`. Every row keyed by an account is deleted with the account (FR-407).
 *
 * ## What is not here
 *
 * No file content, no file name, no metadata and no extracted text (DC-08, FR-720): the
 * dimensions are built from decoded events, which hold only numbers and listed literals. No
 * IP address, no user agent and no identifier of any visitor: the ingestion route passes
 * none in, and there is no column for one. The per-client rate limit counts in memory for
 * exactly this reason (`limiter.ts`); only the operator's limit itself is stored here.
 *
 * INV-3: this module is a database, and only `services/` may import it.
 */

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** How long a process waits for another's write to finish before giving up. */
const BUSY_TIMEOUT_MS = 10_000; // config-exempt: lock wait for a local file, not a product limit

const SCHEMA = `
  create table if not exists events (
    day text not null,
    type text not null,
    dims text not null,
    value real
  );
  create index if not exists events_day on events (day);
  create table if not exists aggregates (
    day text not null,
    type text not null,
    dims text not null,
    bucket integer not null,
    count integer not null,
    primary key (day, type, dims, bucket)
  );
  create table if not exists rollups (
    day text primary key
  );
  create table if not exists ad_revenue_daily (
    day text not null,
    route text not null,
    impressions integer not null,
    revenue_micros integer not null,
    currency text not null,
    primary key (day, route)
  );
  create table if not exists account_daily (
    day text not null,
    account text not null,
    revenue_micros integer not null default 0,
    cost_micros integer not null default 0,
    ai_calls integer not null default 0,
    ai_pages integer not null default 0,
    ai_input_tokens integer not null default 0,
    ai_output_tokens integer not null default 0,
    currency text not null,
    primary key (day, account)
  );
  create table if not exists subscription_events (
    day text not null,
    account text not null,
    change text not null,
    amount_micros integer not null,
    service_period_days integer not null,
    currency text not null
  );
  create index if not exists subscription_events_day on subscription_events (day);
  create table if not exists settings (
    name text primary key,
    value integer not null
  );
`;

/** No measurement: a count with no histogram. */
export const NO_BUCKET = -1;

export interface AggregateRow {
  readonly day: string;
  readonly dims: string;
  readonly bucket: number;
  readonly count: number;
}

export interface AccountTotals {
  readonly account: string;
  readonly revenueMicros: number;
  readonly costMicros: number;
  readonly aiCalls: number;
}

export interface RouteRevenue {
  readonly route: string;
  readonly impressions: number;
  readonly revenueMicros: number;
}

type Row = Readonly<Record<string, unknown>>;

export class AnalyticsStore {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`pragma busy_timeout = ${BUSY_TIMEOUT_MS}`);
    this.db.exec('pragma journal_mode = wal');
    this.db.exec('pragma synchronous = normal');
    this.immediate(() => this.db.exec(SCHEMA));
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  private immediate<T>(work: () => T): T {
    this.db.exec('begin immediate');
    try {
      const result = work();
      this.db.exec('commit');
      return result;
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  // ---- raw events -----------------------------------------------------------------------

  insertEvents(day: string, rows: readonly { readonly type: string; readonly dims: string; readonly value: number | null }[]): void {
    if (rows.length === 0) return;
    const insert = this.db.prepare('insert into events (day, type, dims, value) values (?, ?, ?, ?)');
    this.immediate(() => {
      for (const row of rows) insert.run(day, row.type, row.dims, row.value);
    });
  }

  /** Days holding raw events that have not been rolled up for good. */
  daysToRollUp(): string[] {
    return (
      this.db
        .prepare('select distinct day from events where day not in (select day from rollups) order by day')
        .all() as Row[]
    ).map((row) => String(row['day']));
  }

  /**
   * Replace a day's aggregates with what its raw events say now. Idempotent, so the current
   * day can be rolled up on every sweep and the reports stay current; `final` marks a day
   * that is over, which is not rolled up again.
   */
  rollUp(day: string, bucketOf: (type: string, value: number) => number, final: boolean): void {
    const raw = this.db.prepare('select type, dims, value from events where day = ?').all(day) as Row[];
    const counts = new Map<string, { type: string; dims: string; bucket: number; count: number }>();
    for (const row of raw) {
      const type = String(row['type']);
      const dims = String(row['dims']);
      const value = row['value'];
      const bucket = typeof value === 'number' ? bucketOf(type, value) : NO_BUCKET;
      const key = `${type}\u0000${dims}\u0000${bucket}`;
      const entry = counts.get(key);
      if (entry === undefined) counts.set(key, { type, dims, bucket, count: 1 });
      else entry.count += 1;
    }
    this.immediate(() => {
      this.db.prepare('delete from aggregates where day = ?').run(day);
      const insert = this.db.prepare('insert into aggregates (day, type, dims, bucket, count) values (?, ?, ?, ?, ?)');
      for (const entry of counts.values()) insert.run(day, entry.type, entry.dims, entry.bucket, entry.count);
      if (final) this.db.prepare('insert or ignore into rollups (day) values (?)').run(day);
    });
  }

  /** FR-725: delete raw rows older than `day`. Aggregates are untouched. */
  deleteRawBefore(day: string): number {
    return this.immediate(() => {
      const events = this.db.prepare('delete from events where day < ?').run(day).changes as number;
      const subscriptions = this.db.prepare('delete from subscription_events where day < ?').run(day).changes as number;
      return events + subscriptions;
    });
  }

  oldestRawDay(): string | undefined {
    const row = this.db.prepare('select min(day) as day from events').get() as Row;
    return row['day'] === null ? undefined : String(row['day']);
  }

  aggregates(type: string, from: string, to: string): AggregateRow[] {
    return (
      this.db
        .prepare('select day, dims, bucket, count from aggregates where type = ? and day between ? and ? order by day')
        .all(type, from, to) as Row[]
    ).map((row) => ({
      day: String(row['day']),
      dims: String(row['dims']),
      bucket: Number(row['bucket']),
      count: Number(row['count']),
    }));
  }

  // ---- advertising revenue (FR-712) -----------------------------------------------------

  /** Replace the figure for each (day, route): a network revises its reports, and a re-import is the revision. */
  replaceAdRevenue(rows: readonly { day: string; route: string; impressions: number; revenueMicros: number; currency: string }[]): void {
    const upsert = this.db.prepare(
      `insert into ad_revenue_daily (day, route, impressions, revenue_micros, currency) values (?, ?, ?, ?, ?)
       on conflict (day, route) do update set impressions = excluded.impressions,
         revenue_micros = excluded.revenue_micros, currency = excluded.currency`,
    );
    this.immediate(() => {
      for (const row of rows) upsert.run(row.day, row.route, row.impressions, row.revenueMicros, row.currency);
    });
  }

  adRevenue(from: string, to: string): RouteRevenue[] {
    return (
      this.db
        .prepare(
          `select route, sum(impressions) as impressions, sum(revenue_micros) as revenue
           from ad_revenue_daily where day between ? and ? group by route order by route`,
        )
        .all(from, to) as Row[]
    ).map((row) => ({ route: String(row['route']), impressions: Number(row['impressions']), revenueMicros: Number(row['revenue']) }));
  }

  // ---- accounts (FR-713, FR-714) --------------------------------------------------------

  addAiUsage(row: { day: string; account: string; pages: number; inputTokens: number; outputTokens: number; costMicros: number; currency: string }): void {
    this.db
      .prepare(
        `insert into account_daily (day, account, cost_micros, ai_calls, ai_pages, ai_input_tokens, ai_output_tokens, currency)
         values (?, ?, ?, 1, ?, ?, ?, ?)
         on conflict (day, account) do update set cost_micros = cost_micros + excluded.cost_micros,
           ai_calls = ai_calls + 1, ai_pages = ai_pages + excluded.ai_pages,
           ai_input_tokens = ai_input_tokens + excluded.ai_input_tokens,
           ai_output_tokens = ai_output_tokens + excluded.ai_output_tokens`,
      )
      .run(row.day, row.account, row.costMicros, row.pages, row.inputTokens, row.outputTokens, row.currency);
  }

  /**
   * A subscription event, and the revenue it brings spread over the days it pays for. One
   * transaction, so a report never sees the event without its revenue or half of either.
   */
  addSubscription(
    event: { day: string; account: string; change: string; amountMicros: number; servicePeriodDays: number; currency: string },
    revenueByDay: readonly (readonly [day: string, micros: number])[],
  ): void {
    const upsert = this.db.prepare(
      `insert into account_daily (day, account, revenue_micros, currency) values (?, ?, ?, ?)
       on conflict (day, account) do update set revenue_micros = revenue_micros + excluded.revenue_micros`,
    );
    this.immediate(() => {
      this.db
        .prepare(
          `insert into subscription_events (day, account, change, amount_micros, service_period_days, currency)
           values (?, ?, ?, ?, ?, ?)`,
        )
        .run(event.day, event.account, event.change, event.amountMicros, event.servicePeriodDays, event.currency);
      for (const [day, micros] of revenueByDay) upsert.run(day, event.account, micros, event.currency);
    });
  }

  accountTotals(from: string, to: string): AccountTotals[] {
    return (
      this.db
        .prepare(
          `select account, sum(revenue_micros) as revenue, sum(cost_micros) as cost, sum(ai_calls) as calls
           from account_daily where day between ? and ? group by account order by account`,
        )
        .all(from, to) as Row[]
    ).map((row) => ({
      account: String(row['account']),
      revenueMicros: Number(row['revenue']),
      costMicros: Number(row['cost']),
      aiCalls: Number(row['calls']),
    }));
  }

  // ---- settings -------------------------------------------------------------------------

  /** An operator setting, if one is set. Read on each use, so a change holds at once (DC-09). */
  setting(name: string): number | undefined {
    const row = this.db.prepare('select value from settings where name = ?').get(name) as Row | undefined;
    return row === undefined ? undefined : Number(row['value']);
  }

  setSetting(name: string, value: number | undefined): void {
    if (value === undefined) this.db.prepare('delete from settings where name = ?').run(name);
    else this.db.prepare('insert into settings (name, value) values (?, ?) on conflict (name) do update set value = excluded.value').run(name, value);
  }

  /** FR-407: every row keyed by the account. Returns how many went. */
  forgetAccount(account: string): number {
    return this.immediate(
      () =>
        (this.db.prepare('delete from account_daily where account = ?').run(account).changes as number) +
        (this.db.prepare('delete from subscription_events where account = ?').run(account).changes as number),
    );
  }
}
