/**
 * Analytics events — FR-703, FR-720, FR-721, FR-723, INV-6.
 *
 * The first things tested here are types, not values: that no analytics event can carry a
 * file name, file content or document metadata. FR-720 is a requirement about what is
 * recorded, so the check that matters is the one that fails before anything runs. Each
 * `@ts-expect-error` below is a compile-time assertion — if the guard were removed, the
 * directive would have no error to expect and `tsc` would fail on it instead.
 */

import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createError } from '../errors/create.js';
import {
  asFileContent,
  asFileName,
  type ContainsForbidden,
  type DocumentMetadata,
} from '../errors/forbidden.js';

import {
  ESSENTIAL_EVENT_TYPES,
  failureFieldsOf,
  isEssential,
  noAnalytics,
  report,
  type AnalyticsEvent,
  type FunnelEvent,
  type QuotaExhaustedEvent,
  type SessionStartEvent,
  type ToolNavigationEvent,
  type ToolRunEvent,
  type ToolStartedEvent,
  type WebVitalEvent,
} from './events.js';
import { asAccountRef, isoDayOf, ledgerRecord, type AiUsageRecord, type AdRevenueRecord, type SubscriptionRecord } from './ledger.js';

type Expect<T extends true> = T;
type Clean<T> = ContainsForbidden<T> extends false ? true : false;

/**
 * FR-720, as compile-time facts: every event and every ledger record carries nothing
 * forbidden. A field typed `string` or `unknown` added to any of them makes its line fail.
 */
type _Started = Expect<Clean<ToolStartedEvent>>;
type _Run = Expect<Clean<ToolRunEvent>>;
type _Session = Expect<Clean<SessionStartEvent>>;
type _Navigation = Expect<Clean<ToolNavigationEvent>>;
type _Vital = Expect<Clean<WebVitalEvent>>;
type _Funnel = Expect<Clean<FunnelEvent>>;
type _Quota = Expect<Clean<QuotaExhaustedEvent>>;
type _Union = Expect<Clean<AnalyticsEvent>>;
type _Ad = Expect<Clean<AdRevenueRecord>>;
type _Ai = Expect<Clean<AiUsageRecord>>;
type _Subscription = Expect<Clean<SubscriptionRecord>>;

const completed: ToolRunEvent = {
  type: 'tool-run',
  tool: 'merge-pdf',
  tier: 'client',
  outcome: 'completed',
  inputCount: 3,
  outputCount: 1,
  inputSizeBand: '1-5mb',
  durationMs: 1_800,
};

describe('an event containing file content is a type error', () => {
  const sink = vi.fn();

  it('refuses bytes in a property the event does not declare', () => {
    // The case the fixed shapes cannot catch on their own: a variable rather than a literal,
    // so TypeScript's excess-property check never runs. `Safe<E>` at `report` is what fails.
    const withContent = { ...completed, content: asFileContent(new Uint8Array([37, 80, 68, 70])) };
    // @ts-expect-error — FR-720: file content in an analytics event does not compile.
    report(sink, withContent);
  });

  it('refuses a file name', () => {
    const withName = { ...completed, name: asFileName('passport.pdf') };
    // @ts-expect-error — FR-720: a file name in an analytics event does not compile.
    report(sink, withName);
  });

  it('refuses document metadata', () => {
    const metadata = {} as DocumentMetadata;
    const withMetadata = { ...completed, metadata };
    // @ts-expect-error — FR-720: document metadata in an analytics event does not compile.
    report(sink, withMetadata);
  });

  it('refuses extracted text, which arrives as a wide string', () => {
    const extracted: string = 'Account number 0000 0000';
    const withText = { ...completed, excerpt: extracted };
    // @ts-expect-error — FR-720: free-form text in an analytics event does not compile.
    report(sink, withText);
  });

  it('refuses an open tool identifier, which a file name fits in', () => {
    const tool: string = 'merge-pdf';
    // @ts-expect-error — `tool` is `RegisteredToolId`; a wide string is not one.
    report(sink, { ...completed, tool });
  });

  it('refuses file content in a ledger record', () => {
    const account = asAccountRef('acct_12345678');
    if (account === undefined) throw new Error('fixture account reference is malformed');
    const usage = {
      day: isoDayOf(0),
      account,
      operation: 'summarize',
      pages: 3,
      inputTokens: 1_200,
      outputTokens: 300,
      costMicros: 4_000,
      currency: 'USD',
      prompt: asFileContent(new Uint8Array(1)),
    } as const;
    // @ts-expect-error — FR-720: the AI tier's input does not travel with its cost.
    ledgerRecord(usage);
  });

  it('accepts the event that carries only what it should', () => {
    report(sink, completed);
    expect(sink).toHaveBeenCalledWith(completed);
  });
});

describe('the event', () => {
  it('describes the operation and nothing about the documents', () => {
    expect(Object.keys(completed).sort()).toEqual([
      'durationMs',
      'inputCount',
      'inputSizeBand',
      'outcome',
      'outputCount',
      'tier',
      'tool',
      'type',
    ]);
  });

  it('types the union as carrying nothing forbidden', () => {
    expectTypeOf<ContainsForbidden<AnalyticsEvent>>().toEqualTypeOf<false>();
  });
});

describe('what is essential (FR-723)', () => {
  it('is the per-tool run counts and nothing that describes a visit', () => {
    expect([...ESSENTIAL_EVENT_TYPES].sort()).toEqual(['tool-run', 'tool-started']);
  });

  it.each<AnalyticsEvent>([
    { type: 'session-start', channel: 'organic-search', landing: 'merge-pdf' },
    { type: 'tool-navigation', from: 'merge-pdf', to: 'compress-pdf' },
    { type: 'web-vital', route: 'merge-pdf', metric: 'lcp', value: 2_100 },
    { type: 'funnel', step: 'tool-used', firstRoute: 'merge-pdf' },
  ])('treats $type as needing consent', (event) => {
    expect(isEssential(event)).toBe(false);
  });
});

describe('failureFieldsOf', () => {
  it('reports the taxonomy class and the stable code', () => {
    expect(failureFieldsOf(createError('CorruptDocument', { stage: 'page-tree' }))).toEqual({
      failureClass: 'document_unreadable',
      failureCode: 'corrupt_document',
    });
  });

  it('groups kinds by class while keeping them apart by code', () => {
    const range = failureFieldsOf(createError('InvalidInput', { expectation: 'page-range' }));
    const size = failureFieldsOf(createError('FileTooLarge', { limitBytes: 1, actualBytes: 2 }));

    expect(range.failureClass).toBe(size.failureClass);
    expect(range.failureCode).not.toBe(size.failureCode);
  });

  it('carries nothing from the error detail beyond its classification', () => {
    const fields = failureFieldsOf(createError('Timeout', { limitMs: 30_000 }));
    expect(Object.keys(fields).sort()).toEqual(['failureClass', 'failureCode']);
  });
});

describe('report (FR-721)', () => {
  it('swallows a sink that throws', () => {
    expect(() =>
      report(() => {
        throw new Error('collector unreachable');
      }, completed),
    ).not.toThrow();
  });

  it('collects nothing by default', () => {
    expect(() => report(noAnalytics, completed)).not.toThrow();
    expect(noAnalytics(completed)).toBeUndefined();
  });

  it('is synchronous, so no caller can await it', () => {
    expect(report(noAnalytics, completed)).toBeUndefined();
  });
});
