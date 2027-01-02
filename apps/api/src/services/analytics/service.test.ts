/**
 * The analytics service — FR-700 to FR-715, FR-720, FR-725.
 *
 * Over a real SQLite file in a private directory, with a clock the suite moves. The two
 * requirements the acceptance names — FR-712 and FR-714 — are asserted as the figures an
 * operator would read: revenue per operation for a route, and margin for an account over a
 * month that an annual payment only partly covers.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import {
  asAccountRef,
  ledgerRecord,
  parseIsoDay,
  report,
  type AccountRef,
  type IsoDay,
} from '@misterpdf/core';

import { AnalyticsService, type AnalyticsServiceSettings } from './service.js';

const DAY = 86_400_000;

interface Harness {
  readonly analytics: AnalyticsService;
  readonly file: string;
  advance(ms: number): void;
  dispose(): void;
}

let harness: Harness | undefined;

function open(overrides: Partial<AnalyticsServiceSettings> = {}): Harness {
  const root = mkdtempSync(path.join(tmpdir(), 'api-analytics-'));
  const file = path.join(root, 'analytics.sqlite');
  let now = Date.UTC(2027, 0, 15, 12, 0, 0);
  const analytics = new AnalyticsService(file, {
    maxBatchEvents: 50,
    rawRetentionMonths: 14,
    reportingCurrency: 'USD',
    batchesPerClientPerMinute: 3,
    now: () => now,
    ...overrides,
  });
  harness = {
    analytics,
    file,
    advance: (ms) => {
      now += ms;
    },
    dispose: () => {
      analytics.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
  return harness;
}

afterEach(() => {
  harness?.dispose();
  harness = undefined;
});

const day = (value: string): IsoDay => {
  const parsed = parseIsoDay(value);
  if (parsed === undefined) throw new Error(`fixture day ${value} is not a day`);
  return parsed;
};
const account = (value: string): AccountRef => {
  const parsed = asAccountRef(value);
  if (parsed === undefined) throw new Error(`fixture account ${value} is malformed`);
  return parsed;
};

const run = (tool: string, outcome: string, durationMs: number, extra: Record<string, unknown> = {}) => ({
  type: 'tool-run',
  tool,
  tier: 'client',
  outcome,
  inputCount: 1,
  outputCount: outcome === 'completed' ? 1 : 0,
  inputSizeBand: '1-5mb',
  durationMs,
  ...extra,
});
const started = (tool: string) => ({ type: 'tool-started', tool, tier: 'client', inputCount: 1, inputSizeBand: '1-5mb' });
const batch = (events: readonly unknown[], context?: unknown) => ({ v: 1, events, ...(context === undefined ? {} : { context }) });

/** Every text value in every table, so an assertion can say what is and is not stored. */
function everythingStored(file: string): string {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = (db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map((row) => row.name);
    return tables.map((table) => JSON.stringify(db.prepare(`select * from ${table}`).all())).join('\n');
  } finally {
    db.close();
  }
}

describe('product analytics (FR-700 to FR-703)', () => {
  it('counts runs started, completed, failed and aborted per tool, with duration percentiles', () => {
    const { analytics } = open();
    const durations = Array.from({ length: 100 }, (_, index) => 100 + index * 10);
    analytics.ingest(batch(durations.slice(0, 50).map((ms) => run('merge-pdf', 'completed', ms))));
    analytics.ingest(batch(durations.slice(50).map((ms) => run('merge-pdf', 'completed', ms))));
    analytics.ingest(
      batch([
        started('merge-pdf'),
        started('merge-pdf'),
        run('merge-pdf', 'failed', 40, { failureClass: 'document_unreadable', failureCode: 'corrupt_document' }),
        run('merge-pdf', 'aborted', 900),
        run('split-pdf', 'completed', 300),
      ]),
    );
    analytics.sweep();

    const [merge, split] = analytics.toolSummary('2027-01-01', '2027-01-31');
    expect(merge).toMatchObject({ tool: 'merge-pdf', started: 2, completed: 100, failed: 1, aborted: 1 });
    // Within one bucket (ten per cent) of the exact figures: 595, 1045 and 1085.
    expect(merge?.durationMs?.p50).toBeGreaterThan(595 * 0.9);
    expect(merge?.durationMs?.p50).toBeLessThan(595 * 1.1);
    expect(merge?.durationMs?.p95).toBeGreaterThan(1_045 * 0.9);
    expect(merge?.durationMs?.p99).toBeLessThan(1_090 * 1.1);
    expect(split).toMatchObject({ tool: 'split-pdf', completed: 1 });
  });

  it('breaks failures down by the fixed taxonomy (FR-703)', () => {
    const { analytics } = open();
    analytics.ingest(
      batch([
        run('merge-pdf', 'failed', 40, { failureClass: 'document_unreadable', failureCode: 'corrupt_document' }),
        run('merge-pdf', 'failed', 40, { failureClass: 'resource_exhausted', failureCode: 'out_of_memory' }),
        run('merge-pdf', 'failed', 40, { failureClass: 'resource_exhausted', failureCode: 'out_of_memory' }),
      ]),
    );
    analytics.sweep();
    expect(analytics.breakdown('tool-run', '2027-01-15', '2027-01-15', ['failureCode'])).toEqual([
      expect.objectContaining({ dims: { failureCode: 'out_of_memory' }, count: 2 }),
      expect.objectContaining({ dims: { failureCode: 'corrupt_document' }, count: 1 }),
    ]);
  });

  it('segments Core Web Vitals by route and device class (FR-707)', () => {
    const { analytics } = open();
    const vital = (value: number) => ({ type: 'web-vital', route: 'merge-pdf', metric: 'lcp', value });
    analytics.ingest(batch([vital(2_000), vital(2_200)], { device: 'mobile', browser: 'chrome', connection: '3g' }));
    analytics.ingest(batch([vital(800)], { device: 'desktop', browser: 'firefox', connection: '4g' }));
    analytics.sweep();
    const rows = analytics.breakdown('web-vital', '2027-01-15', '2027-01-15', ['route', 'metric', 'device']);
    expect(rows.map((row) => [row.dims, row.count])).toEqual([
      [{ route: 'merge-pdf', metric: 'lcp', device: 'mobile' }, 2],
      [{ route: 'merge-pdf', metric: 'lcp', device: 'desktop' }, 1],
    ]);
    expect(rows[1]?.value?.p50).toBeCloseTo(800, -2);
  });

  it('reports the batch it refused, and stores nothing from it', () => {
    const { analytics } = open();
    expect(analytics.ingest({ v: 1, events: 'lots' })).toBeUndefined();
    expect(analytics.ingest(batch([run('merge-pdf', 'completed', 10), { type: 'tool-run', name: 'x' }]))).toEqual({ accepted: 1, rejected: 1 });
  });
});

describe('nothing from a document is stored, whatever is sent (FR-720)', () => {
  it('keeps no file name, path, user agent or text a batch tries to carry', () => {
    const { analytics, file } = open();
    analytics.ingest(
      batch(
        [
          run('merge-pdf', 'completed', 10, { fileName: 'payslip-march.pdf' }),
          run('merge-pdf', 'completed', 10, { tool: 'contract-final.pdf' }),
          { type: 'web-vital', route: '/my-bank-statement', metric: 'lcp', value: 1 },
          { type: 'funnel', step: 'tool-used', firstRoute: 'merge-pdf', excerpt: 'Account number 0000' },
          run('merge-pdf', 'completed', 10),
        ],
        { device: 'mobile', browser: 'Mozilla/5.0 (Linux; Android 10)', connection: '3g' },
      ),
    );
    analytics.sweep();
    const stored = everythingStored(file);
    for (const fragment of ['payslip', 'contract-final', 'bank-statement', 'Account number', 'Mozilla']) {
      expect(stored).not.toContain(fragment);
    }
    expect(analytics.toolSummary('2027-01-15', '2027-01-15')).toEqual([expect.objectContaining({ tool: 'merge-pdf', completed: 1 })]);
  });
});

describe('server-side events (FR-710, FR-715)', () => {
  it('distinguishes free-tier from paid-tier quota exhaustion', () => {
    const { analytics } = open();
    report(analytics.record, { type: 'quota-exhausted', tier: 'free', scope: 'anonymous-daily' });
    report(analytics.record, { type: 'quota-exhausted', tier: 'free', scope: 'anonymous-daily' });
    report(analytics.record, { type: 'quota-exhausted', tier: 'paid', scope: 'subscription' });
    analytics.sweep();
    expect(analytics.breakdown('quota-exhausted', '2027-01-15', '2027-01-15', ['tier']).map((row) => [row.dims, row.count])).toEqual([
      [{ tier: 'free' }, 2],
      [{ tier: 'paid' }, 1],
    ]);
  });

  it('records the funnel by step and first route (FR-710, FR-711)', () => {
    const { analytics } = open();
    analytics.ingest(batch([{ type: 'funnel', step: 'tool-used', firstRoute: 'merge-pdf' }]));
    report(analytics.record, { type: 'funnel', step: 'registration', firstRoute: 'merge-pdf' });
    analytics.sweep();
    expect(analytics.breakdown('funnel', '2027-01-15', '2027-01-15', ['step', 'firstRoute']).map((row) => row.dims)).toEqual(
      expect.arrayContaining([
        { step: 'tool-used', firstRoute: 'merge-pdf' },
        { step: 'registration', firstRoute: 'merge-pdf' },
      ]),
    );
  });
});

describe('revenue per operation (FR-712)', () => {
  it('divides a route’s advertising revenue by its completed runs over the same days', () => {
    const { analytics } = open();
    analytics.ingest(batch(Array.from({ length: 40 }, () => run('merge-pdf', 'completed', 500))));
    analytics.ingest(batch([run('merge-pdf', 'failed', 40, { failureClass: 'internal', failureCode: 'internal' })]));
    analytics.sweep();

    expect(
      analytics.recordAdRevenue([
        // One route, reported once per URL variant: summed.
        ledgerRecord({ day: day('2027-01-15'), route: 'merge-pdf', impressions: 900, revenueMicros: 1_500_000, currency: 'USD' }),
        ledgerRecord({ day: day('2027-01-15'), route: 'merge-pdf', impressions: 100, revenueMicros: 500_000, currency: 'USD' }),
        ledgerRecord({ day: day('2027-01-15'), route: 'home', impressions: 300, revenueMicros: 250_000, currency: 'USD' }),
      ]),
    ).toEqual({ ok: true });

    expect(analytics.revenuePerOperation('2027-01-01', '2027-01-31')).toEqual([
      { route: 'home', impressions: 300, revenueMicros: 250_000, completedOperations: 0, revenuePerOperationMicros: null },
      // $2.00 over 40 completed merges is five cents a merge; the failed one is not an operation delivered.
      { route: 'merge-pdf', impressions: 1_000, revenueMicros: 2_000_000, completedOperations: 40, revenuePerOperationMicros: 50_000 },
    ]);
  });

  it('treats a second import of a day as the network’s revision, not more revenue', () => {
    const { analytics } = open();
    const row = (revenueMicros: number) => ledgerRecord({ day: day('2027-01-15'), route: 'merge-pdf', impressions: 10, revenueMicros, currency: 'USD' });
    analytics.recordAdRevenue([row(1_000_000)]);
    analytics.recordAdRevenue([row(900_000)]);
    expect(analytics.revenuePerOperation('2027-01-15', '2027-01-15')[0]?.revenueMicros).toBe(900_000);
  });

  it('refuses a whole report with one row in another currency, or malformed', () => {
    const { analytics } = open();
    const good = ledgerRecord({ day: day('2027-01-15'), route: 'merge-pdf', impressions: 10, revenueMicros: 10, currency: 'USD' });
    expect(analytics.recordAdRevenue([good, { ...good, currency: 'EUR' }])).toEqual({ ok: false, reason: 'currency' });
    expect(analytics.recordAdRevenue([good, { ...good, revenueMicros: -5 }])).toEqual({ ok: false, reason: 'malformed' });
    expect(analytics.recordAdRevenue([good, { ...good, revenueMicros: 0.5 }])).toEqual({ ok: false, reason: 'malformed' });
    expect(analytics.revenuePerOperation('2027-01-15', '2027-01-15')).toEqual([]);
  });
});

describe('margin per account (FR-713, FR-714)', () => {
  const alice = account('acct_alice01');
  const bilal = account('acct_bilal02');

  const usage = (who: AccountRef, on: string, costMicros: number) =>
    ledgerRecord({ day: day(on), account: who, operation: 'summarize', pages: 10, inputTokens: 8_000, outputTokens: 900, costMicros, currency: 'USD' });

  it('sets subscription revenue against metered AI cost, per account', () => {
    const { analytics } = open();
    // Alice pays $10 a month and costs $3.50 in January.
    analytics.recordSubscription(
      ledgerRecord({ day: day('2027-01-01'), account: alice, change: 'conversion', amountMicros: 10_000_000, servicePeriodDays: 31, currency: 'USD' }),
    );
    analytics.recordAiUsage(usage(alice, '2027-01-03', 1_500_000));
    analytics.recordAiUsage(usage(alice, '2027-01-20', 2_000_000));
    // Bilal is on a trial: no revenue, real cost. The account that runs at a loss.
    analytics.recordSubscription(
      ledgerRecord({ day: day('2027-01-05'), account: bilal, change: 'trial-start', amountMicros: 0, servicePeriodDays: 0, currency: 'USD' }),
    );
    analytics.recordAiUsage(usage(bilal, '2027-01-06', 800_000));

    expect(analytics.marginPerAccount('2027-01-01', '2027-01-31')).toEqual([
      { account: alice, revenueMicros: 10_000_000, costMicros: 3_500_000, marginMicros: 6_500_000, marginRatio: 0.65, aiCalls: 2 },
      { account: bilal, revenueMicros: 0, costMicros: 800_000, marginMicros: -800_000, marginRatio: null, aiCalls: 1 },
    ]);
  });

  it('counts only the share of an annual payment that falls in the window', () => {
    const { analytics } = open();
    analytics.recordSubscription(
      ledgerRecord({ day: day('2027-01-01'), account: alice, change: 'renewal', amountMicros: 365_000_000, servicePeriodDays: 365, currency: 'USD' }),
    );
    const [january] = analytics.marginPerAccount('2027-01-01', '2027-01-31');
    expect(january?.revenueMicros).toBe(31_000_000);
    const [year] = analytics.marginPerAccount('2027-01-01', '2027-12-31');
    // Whole micro-units, with the remainder on the first day: the parts sum to the payment.
    expect(year?.revenueMicros).toBe(365_000_000);
  });

  it('spreads an amount that does not divide evenly without losing a micro-unit', () => {
    const { analytics } = open();
    analytics.recordSubscription(
      ledgerRecord({ day: day('2027-01-01'), account: alice, change: 'conversion', amountMicros: 10_000_001, servicePeriodDays: 3, currency: 'USD' }),
    );
    expect(analytics.marginPerAccount('2027-01-01', '2027-01-03')[0]?.revenueMicros).toBe(10_000_001);
    expect(analytics.marginPerAccount('2027-01-02', '2027-01-03')[0]?.revenueMicros).toBe(6_666_666);
  });

  it('counts lifecycle events by change (FR-713)', () => {
    const { analytics } = open();
    for (const change of ['trial-start', 'conversion', 'renewal', 'downgrade', 'cancellation'] as const) {
      analytics.recordSubscription(ledgerRecord({ day: day('2027-01-10'), account: alice, change, amountMicros: 0, servicePeriodDays: 0, currency: 'USD' }));
    }
    analytics.sweep();
    expect(analytics.breakdown('subscription-change', '2027-01-10', '2027-01-10', ['change'])).toHaveLength(5);
  });

  it('refuses a cost in another currency, or one that is not whole micro-units', () => {
    const { analytics } = open();
    expect(analytics.recordAiUsage({ ...usage(alice, '2027-01-03', 1), currency: 'GBP' })).toEqual({ ok: false, reason: 'currency' });
    expect(analytics.recordAiUsage({ ...usage(alice, '2027-01-03', 1), costMicros: 1.5 })).toEqual({ ok: false, reason: 'malformed' });
    expect(analytics.marginPerAccount('2027-01-01', '2027-01-31')).toEqual([]);
  });

  it('forgets an account entirely when it is deleted (FR-407)', () => {
    const { analytics, file } = open();
    analytics.recordSubscription(
      ledgerRecord({ day: day('2027-01-01'), account: alice, change: 'conversion', amountMicros: 1_000_000, servicePeriodDays: 1, currency: 'USD' }),
    );
    analytics.recordAiUsage(usage(alice, '2027-01-02', 100));
    analytics.recordAiUsage(usage(bilal, '2027-01-02', 100));
    expect(analytics.forgetAccount(alice)).toBeGreaterThan(0);
    expect(everythingStored(file)).not.toContain('acct_alice01');
    expect(analytics.marginPerAccount('2027-01-01', '2027-01-31').map((row) => row.account)).toEqual([bilal]);
  });
});

describe('the per-client batch limit', () => {
  const CLIENT = 'ipv4 203.0.113.7'; // config-exempt: a documentation address (RFC 5737), the unit under test

  it('holds a client to the configured batches a minute', () => {
    const { analytics, advance } = open();
    expect([1, 2, 3, 4].map(() => analytics.admit(CLIENT).admitted)).toEqual([true, true, true, false]);
    advance(20_000);
    expect(analytics.admit(CLIENT).admitted).toBe(true);
  });

  it('changes at runtime: a new limit holds from the next request, in every process, with no restart', () => {
    const { analytics, file } = open();
    const elsewhere = new AnalyticsService(file, { maxBatchEvents: 50, rawRetentionMonths: 14, reportingCurrency: 'USD', batchesPerClientPerMinute: 3 });
    try {
      expect(analytics.setBatchLimit(1)).toEqual({ ok: true, value: 1 });
      expect(elsewhere.batchLimit()).toBe(1);
      expect(analytics.setBatchLimit(undefined)).toEqual({ ok: true, value: 3 });
      expect(analytics.setBatchLimit(0)).toEqual({ ok: false });
      expect(analytics.setBatchLimit(2.5)).toEqual({ ok: false });
      expect(analytics.batchLimit()).toBe(3);
    } finally {
      elsewhere.close();
    }
  });

  it('keeps no client address anywhere in the store', () => {
    const { analytics, file } = open();
    analytics.admit(CLIENT);
    analytics.ingest(batch([run('merge-pdf', 'completed', 10)]));
    analytics.sweep();
    expect(everythingStored(file)).not.toContain('203.0.113');
  });
});

describe('retention (FR-725)', () => {
  it('deletes raw events past fourteen months and keeps their aggregates', () => {
    const { analytics, file, advance } = open();
    analytics.ingest(batch([run('merge-pdf', 'completed', 500), run('merge-pdf', 'completed', 700)]));
    analytics.recordSubscription(
      ledgerRecord({ day: day('2027-01-15'), account: account('acct_alice01'), change: 'conversion', amountMicros: 5, servicePeriodDays: 1, currency: 'USD' }),
    );
    analytics.sweep();

    advance(13 * 31 * DAY);
    expect(analytics.sweep().purged).toBe(0);

    advance(60 * DAY);
    const swept = analytics.sweep();
    expect(swept.purged).toBeGreaterThan(0);

    const db = new DatabaseSync(file, { readOnly: true });
    try {
      expect(db.prepare('select count(*) as n from events').get()).toEqual({ n: 0 });
      expect(db.prepare('select count(*) as n from subscription_events').get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
    // The aggregate outlives the raw rows: January's runs and their durations are still there.
    expect(analytics.toolSummary('2027-01-15', '2027-01-15')).toEqual([
      expect.objectContaining({ tool: 'merge-pdf', completed: 2, durationMs: expect.objectContaining({ p50: expect.any(Number) }) }),
    ]);
  });

  it('keeps fewer months when the operator says so', () => {
    const { analytics, advance } = open({ rawRetentionMonths: 1 });
    analytics.ingest(batch([run('merge-pdf', 'completed', 500)]));
    analytics.sweep();
    advance(40 * DAY);
    expect(analytics.sweep().purged).toBe(1);
  });

  it('rolls up a day before it can be deleted, even one no sweep saw while it was current', () => {
    const { analytics, advance } = open();
    analytics.ingest(batch([run('merge-pdf', 'completed', 500)]));
    advance(15 * 31 * DAY);
    analytics.sweep();
    expect(analytics.toolSummary('2027-01-15', '2027-01-15')).toEqual([expect.objectContaining({ completed: 1 })]);
  });
});
