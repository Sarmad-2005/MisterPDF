/**
 * The browser collector — FR-704 to FR-707, FR-710, FR-721 to FR-724.
 *
 * The three properties this suite exists for, each asserted on what reaches the transport
 * rather than on internal state:
 *
 *   - a failing analytics endpoint does not fail the operation (FR-721);
 *   - consent withheld means no non-essential event is sent, and no context (FR-723);
 *   - nothing sent carries an identifier or a raw signal (FR-722, FR-724, FR-704).
 */

import { describe, expect, it, vi } from 'vitest';
import type { AnalyticsBatch, AnalyticsEvent, ClientContext, ToolRunEvent } from '@misterpdf/core';

import { browserFamilyOf, channelOf, connectionClassOf, deviceClassOf } from './classify.js';
import { createCollector } from './collector.js';
import { CONSENT_STORAGE_KEY, consentRequired, readConsent, type ConsentState } from './consent.js';
import { pageViewed, toolUsed } from './session.js';
import { createSiteAnalytics } from './site.js';
import { clsOf, inpOf } from './vitals.js';

const CONTEXT: ClientContext = { device: 'mobile', browser: 'chrome', connection: '3g' };

const run: ToolRunEvent = {
  type: 'tool-run',
  tool: 'merge-pdf',
  tier: 'client',
  outcome: 'completed',
  inputCount: 2,
  outputCount: 1,
  inputSizeBand: '1-5mb',
  durationMs: 900,
};
const started: AnalyticsEvent = { type: 'tool-started', tool: 'merge-pdf', tier: 'client', inputCount: 2, inputSizeBand: '1-5mb' };
const session: AnalyticsEvent = { type: 'session-start', channel: 'organic-search', landing: 'merge-pdf' };
const vital: AnalyticsEvent = { type: 'web-vital', route: 'merge-pdf', metric: 'lcp', value: 1_900 };

/** A clock the test turns by hand. */
function manualTimers() {
  const pending: (() => void)[] = [];
  return {
    schedule: (task: () => void) => {
      pending.push(task);
      return () => pending.splice(pending.indexOf(task), 1);
    },
    fire: () => pending.splice(0).forEach((task) => task()),
    pending: () => pending.length,
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
}

function collectorWith(consent: ConsentState, maxBatchEvents = 10) {
  const sent: AnalyticsBatch[] = [];
  const timers = manualTimers();
  const collector = createCollector(
    { maxBatchEvents, flushIntervalMs: 5_000 },
    {
      transport: (body) => void sent.push(JSON.parse(body) as AnalyticsBatch),
      consent: () => consent,
      context: () => CONTEXT,
      schedule: timers.schedule,
    },
  );
  return { collector, sent, timers };
}

describe('collection never blocks or fails an operation (FR-721)', () => {
  it('queues and returns at once, sending later', () => {
    const { collector, sent, timers } = collectorWith('not-required');
    collector.sink(run);
    expect(sent).toEqual([]);
    expect(timers.pending()).toBe(1);
    timers.fire();
    expect(sent).toHaveLength(1);
  });

  it('survives a transport that throws', () => {
    const collector = createCollector(
      { maxBatchEvents: 1, flushIntervalMs: 5_000 },
      {
        transport: () => {
          throw new TypeError('Failed to fetch');
        },
        consent: () => 'not-required',
        context: () => CONTEXT,
      },
    );
    expect(() => collector.sink(run)).not.toThrow();
  });

  it('survives a transport that rejects, without an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const collector = createCollector(
      { maxBatchEvents: 1, flushIntervalMs: 5_000 },
      {
        transport: () => Promise.reject(new Error('503 from the analytics endpoint')),
        consent: () => 'not-required',
        context: () => CONTEXT,
      },
    );
    collector.sink(run);
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('survives a context that throws', () => {
    const collector = createCollector(
      { maxBatchEvents: 1, flushIntervalMs: 5_000 },
      {
        transport: () => undefined,
        consent: () => 'granted',
        context: () => {
          throw new Error('navigator went away');
        },
      },
    );
    expect(() => collector.sink(run)).not.toThrow();
  });

  it('sends a full batch without waiting for the timer', () => {
    const { collector, sent } = collectorWith('not-required', 2);
    collector.sink(started);
    collector.sink(run);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.events).toHaveLength(2);
  });
});

describe('consent withheld means no non-essential events (FR-723)', () => {
  it.each<ConsentState>(['undecided', 'denied'])('sends only run counts, without context, while %s', (state) => {
    const { collector, sent, timers } = collectorWith(state);
    for (const event of [started, run, session, vital]) collector.sink(event);
    timers.fire();

    expect(sent).toEqual([{ v: 1, events: [started, run] }]);
    expect(sent[0]).not.toHaveProperty('context');
  });

  it('drops rather than holds what it withheld, so consent later does not release it', () => {
    let consent: ConsentState = 'undecided';
    const sent: AnalyticsBatch[] = [];
    const timers = manualTimers();
    const collector = createCollector(
      { maxBatchEvents: 10, flushIntervalMs: 5_000 },
      { transport: (body) => void sent.push(JSON.parse(body) as AnalyticsBatch), consent: () => consent, context: () => CONTEXT, schedule: timers.schedule },
    );
    collector.sink(session);
    consent = 'granted';
    timers.fire();
    expect(sent).toEqual([]);
  });

  it('drops a queued event whose consent was withdrawn before it was sent', () => {
    let consent: ConsentState = 'granted';
    const sent: AnalyticsBatch[] = [];
    const timers = manualTimers();
    const collector = createCollector(
      { maxBatchEvents: 10, flushIntervalMs: 5_000 },
      { transport: (body) => void sent.push(JSON.parse(body) as AnalyticsBatch), consent: () => consent, context: () => CONTEXT, schedule: timers.schedule },
    );
    collector.sink(session);
    collector.sink(run);
    consent = 'denied';
    timers.fire();
    expect(sent).toEqual([{ v: 1, events: [run] }]);
  });

  it('sends everything, with context, once consent is given', () => {
    const { collector, sent, timers } = collectorWith('granted');
    for (const event of [started, run, session, vital]) collector.sink(event);
    timers.fire();
    expect(sent).toEqual([{ v: 1, context: CONTEXT, events: [started, run, session, vital] }]);
  });

  it('remembers nothing about the visit without consent', () => {
    const sessionStorage = memoryStorage();
    const site = createSiteAnalytics({
      settings: { maxBatchEvents: 10, flushIntervalMs: 5_000 },
      transport: () => undefined,
      consentRequired: true,
      consentStorage: memoryStorage(),
      sessionStorage,
      context: () => CONTEXT,
    });
    site.pageViewed('merge-pdf', () => 'direct');
    site.sink(run);
    expect(sessionStorage.values.size).toBe(0);
  });
});

describe('nothing sent can identify a visitor (FR-722, FR-724)', () => {
  it('sends no identifier of any kind in a batch', () => {
    const { collector, sent, timers } = collectorWith('granted');
    collector.sink(session);
    timers.fire();
    expect(Object.keys(sent[0] ?? {}).sort()).toEqual(['context', 'events', 'v']);
  });

  it('funnels a visit into one tool-used step, attributed to where it landed (FR-710, FR-711)', () => {
    const sent: AnalyticsBatch[] = [];
    const timers = manualTimers();
    const site = createSiteAnalytics({
      settings: { maxBatchEvents: 50, flushIntervalMs: 5_000 },
      transport: (body) => void sent.push(JSON.parse(body) as AnalyticsBatch),
      consentRequired: false,
      consentStorage: undefined,
      sessionStorage: memoryStorage(),
      context: () => CONTEXT,
      schedule: timers.schedule,
    });
    site.pageViewed('compress-pdf', () => 'organic-search');
    site.pageViewed('merge-pdf', () => 'internal');
    site.sink(run);
    site.sink(run);
    timers.fire();

    expect(sent[0]?.events).toEqual([
      { type: 'session-start', channel: 'organic-search', landing: 'compress-pdf' },
      { type: 'tool-navigation', from: 'compress-pdf', to: 'merge-pdf' },
      run,
      { type: 'funnel', step: 'tool-used', firstRoute: 'compress-pdf' },
      run,
    ]);
  });

  it('honours an answer even where storage refuses to keep it', () => {
    const refusing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const site = createSiteAnalytics({
      settings: { maxBatchEvents: 10, flushIntervalMs: 5_000 },
      transport: () => undefined,
      consentRequired: true,
      consentStorage: refusing,
      sessionStorage: memoryStorage(),
      context: () => CONTEXT,
    });
    expect(site.consent()).toBe('undecided');
    site.choose('denied');
    expect(site.consent()).toBe('denied');
  });
});

describe('where consent is required', () => {
  it('asks in a listed region, and where the time zone cannot be read', () => {
    expect(consentRequired('Europe/Berlin', ['Europe/'])).toBe(true);
    expect(consentRequired('Asia/Karachi', ['Europe/'])).toBe(false);
    expect(consentRequired(undefined, ['Europe/'])).toBe(true);
    expect(consentRequired('Asia/Karachi', ['*'])).toBe(true);
  });

  it('reads a stored answer, and reads anything else as undecided', () => {
    expect(readConsent(memoryStorage({ [CONSENT_STORAGE_KEY]: 'granted' }), true)).toBe('granted');
    expect(readConsent(memoryStorage({ [CONSENT_STORAGE_KEY]: 'yes' }), true)).toBe('undecided');
    expect(readConsent(memoryStorage({ [CONSENT_STORAGE_KEY]: 'denied' }), false)).toBe('not-required');
  });
});

describe('classification at collection time (FR-704, FR-705)', () => {
  const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
  const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0';
  const SAMSUNG = 'Mozilla/5.0 (Linux; Android 13; SM-A515F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
  const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15';

  it.each([
    [ANDROID_CHROME, 'chrome'],
    [IPHONE_SAFARI, 'safari'],
    [EDGE, 'edge'],
    [SAMSUNG, 'samsung-internet'],
    ['curl/8.4.0', 'other'],
  ] as const)('reads a browser family', (userAgent, family) => {
    expect(browserFamilyOf(userAgent)).toBe(family);
  });

  it('reads a device class, including an iPad that asks for the desktop site', () => {
    expect(deviceClassOf({ userAgent: ANDROID_CHROME })).toBe('mobile');
    expect(deviceClassOf({ userAgent: IPHONE_SAFARI })).toBe('mobile');
    expect(deviceClassOf({ userAgent: EDGE })).toBe('desktop');
    expect(deviceClassOf({ userAgent: IPAD_DESKTOP, maxTouchPoints: 5 })).toBe('tablet');
    expect(deviceClassOf({ userAgent: '' })).toBe('unknown');
  });

  it('reads a connection class, and unknown where the API is absent', () => {
    expect(connectionClassOf('3g')).toBe('3g');
    expect(connectionClassOf(undefined)).toBe('unknown');
    expect(connectionClassOf('5g')).toBe('unknown');
  });

  it.each([
    ['', null, 'direct'],
    ['https://www.google.com.pk/', null, 'organic-search'], // config-exempt: a referrer fixture, never fetched
    ['https://www.google.com/search?q=merge+my+payslips', 'cpc', 'paid-search'], // config-exempt: a referrer fixture, never fetched
    ['https://l.facebook.com/', null, 'social'], // config-exempt: a referrer fixture, never fetched
    ['https://mail.google.com/', null, 'email'], // config-exempt: a referrer fixture, never fetched
    ['https://misterpdf.example/merge-pdf', null, 'internal'], // config-exempt: a referrer fixture, never fetched
    ['https://forum.example.org/thread/1', null, 'referral'], // config-exempt: a referrer fixture, never fetched
    ['https://google.example.net/', null, 'referral'], // config-exempt: a referrer fixture, never fetched
    ['not a url', null, 'direct'],
  ] as const)('reads the channel of a visit from %s', (referrer, campaignMedium, channel) => {
    expect(channelOf({ referrer, ownHost: 'misterpdf.example', campaignMedium })).toBe(channel);
  });
});

describe('the visit, remembered in the browser only', () => {
  it('starts a visit once, and records moves between tools but not to the home page', () => {
    const storage = memoryStorage();
    expect(pageViewed(storage, 'home', () => 'direct')).toEqual([{ type: 'session-start', channel: 'direct', landing: 'home' }]);
    expect(pageViewed(storage, 'merge-pdf', () => 'internal')).toEqual([]);
    expect(pageViewed(storage, 'home', () => 'internal')).toEqual([]);
    expect(pageViewed(storage, 'split-pdf', () => 'internal')).toEqual([{ type: 'tool-navigation', from: 'merge-pdf', to: 'split-pdf' }]);
    expect(pageViewed(storage, 'split-pdf', () => 'internal')).toEqual([]);
  });

  it('counts the funnel step once per visit', () => {
    const storage = memoryStorage();
    pageViewed(storage, 'merge-pdf', () => 'direct');
    expect(toolUsed(storage)).toHaveLength(1);
    expect(toolUsed(storage)).toEqual([]);
  });

  it('starts afresh from storage it cannot read', () => {
    const storage = memoryStorage({ 'misterpdf.analytics-session': '{not json' });
    expect(pageViewed(storage, 'merge-pdf', () => 'direct')).toHaveLength(1);
  });
});

describe('web vitals (FR-707)', () => {
  it('takes CLS as the largest session window, ignoring shifts after input', () => {
    expect(
      clsOf([
        { value: 0.05, startTime: 100, hadRecentInput: false },
        { value: 0.05, startTime: 600, hadRecentInput: false },
        { value: 0.5, startTime: 700, hadRecentInput: true },
        // More than a second later: a new window.
        { value: 0.02, startTime: 3_000, hadRecentInput: false },
      ]),
    ).toBeCloseTo(0.1);
  });

  it('closes a CLS window at five seconds however close the shifts are', () => {
    const shifts = Array.from({ length: 12 }, (_, index) => ({ value: 0.01, startTime: index * 900, hadRecentInput: false }));
    expect(clsOf(shifts)).toBeCloseTo(0.06);
  });

  it('takes INP as the worst interaction, discounting one outlier per fifty', () => {
    expect(inpOf([])).toBeUndefined();
    expect(inpOf([40, 300, 80])).toBe(300);
    const many = [...Array.from({ length: 99 }, () => 50), 900];
    expect(inpOf(many)).toBe(50);
  });
});
