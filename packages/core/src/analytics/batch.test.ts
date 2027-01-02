/**
 * The ingestion decoder — FR-720, FR-704.
 *
 * The runtime half of FR-720. The types stop this repository's code putting a file name in
 * an event; this stops a request doing it. The cases that matter are the ones a well-meaning
 * collector would produce: an extra property, a path where a route identifier goes, the
 * user agent where the browser family goes.
 */

import { describe, expect, it } from 'vitest';

import { decodeBatch } from './batch.js';
import { asAccountRef, parseIsoDay } from './ledger.js';
import { routeIdOf, sizeBandOf, quotaTierOf } from './vocabulary.js';

const run = {
  type: 'tool-run',
  tool: 'merge-pdf',
  tier: 'client',
  outcome: 'completed',
  inputCount: 2,
  outputCount: 1,
  inputSizeBand: '1-5mb',
  durationMs: 812,
};

const batch = (events: readonly unknown[], extra: Record<string, unknown> = {}) => ({ v: 1, events, ...extra });

describe('decodeBatch', () => {
  it('keeps an event that is exactly a known shape', () => {
    expect(decodeBatch(batch([run]), 50)).toEqual({ context: undefined, events: [run], rejected: 0 });
  });

  it('drops an event carrying a property it does not declare', () => {
    const decoded = decodeBatch(batch([{ ...run, fileName: 'payslip-march.pdf' }]), 50);
    expect(decoded?.events).toEqual([]);
    expect(decoded?.rejected).toBe(1);
  });

  it('drops an event whose tool is not a registered identifier', () => {
    expect(decodeBatch(batch([{ ...run, tool: 'contract-final.pdf' }]), 50)?.events).toEqual([]);
  });

  it('drops a number field given as text', () => {
    expect(decodeBatch(batch([{ ...run, durationMs: '812' }]), 50)?.events).toEqual([]);
  });

  it('drops a failure class on a run that did not fail', () => {
    const decoded = decodeBatch(batch([{ ...run, failureClass: 'internal', failureCode: 'internal' }]), 50);
    expect(decoded?.events).toEqual([]);
  });

  it('keeps a failed run with its class and code, and checks both', () => {
    const failed = { ...run, outcome: 'failed', outputCount: 0, failureClass: 'document_unreadable', failureCode: 'corrupt_document' };
    expect(decodeBatch(batch([failed]), 50)?.events).toEqual([failed]);
    expect(decodeBatch(batch([{ ...failed, failureCode: 'my document is broken' }]), 50)?.events).toEqual([]);
  });

  it('refuses the funnel steps only the server can observe', () => {
    const paid = { type: 'funnel', step: 'paid-conversion', firstRoute: 'merge-pdf' };
    const used = { type: 'funnel', step: 'tool-used', firstRoute: 'merge-pdf' };
    expect(decodeBatch(batch([paid, used]), 50)?.events).toEqual([used]);
  });

  it('refuses quota exhaustion from a browser: the service that refused records it', () => {
    const quota = { type: 'quota-exhausted', tier: 'free', scope: 'anonymous-daily' };
    expect(decodeBatch(batch([quota]), 50)?.events).toEqual([]);
  });

  it('keeps a context made of classes, and drops one carrying a raw user agent', () => {
    const context = { device: 'mobile', browser: 'chrome', connection: '3g' };
    expect(decodeBatch(batch([run], { context }), 50)?.context).toEqual(context);

    const raw = { ...context, browser: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/120.0' };
    const decoded = decodeBatch(batch([run], { context: raw }), 50);
    expect(decoded?.context).toBeUndefined();
    expect(decoded?.events).toEqual([run]);
  });

  it('refuses a batch larger than the configured ceiling', () => {
    expect(decodeBatch(batch([run, run, run]), 2)).toBeUndefined();
  });

  it('refuses anything that is not a batch', () => {
    expect(decodeBatch(null, 50)).toBeUndefined();
    expect(decodeBatch([run], 50)).toBeUndefined();
    expect(decodeBatch({ v: 2, events: [] }, 50)).toBeUndefined();
    expect(decodeBatch({ v: 1, events: [], sessionId: 'abc' }, 50)).toBeUndefined();
  });

  it('drops a navigation from a tool to itself, which is a reload', () => {
    expect(decodeBatch(batch([{ type: 'tool-navigation', from: 'merge-pdf', to: 'merge-pdf' }]), 50)?.events).toEqual([]);
  });

  it('bounds a vital by its unit', () => {
    const cls = { type: 'web-vital', route: 'home', metric: 'cls', value: 0.12 };
    const lcp = { type: 'web-vital', route: 'home', metric: 'lcp', value: 9_999_999 };
    expect(decodeBatch(batch([cls, lcp]), 50)?.events).toEqual([cls]);
  });
});

describe('the vocabulary', () => {
  it.each([
    [0, 'under-1mb'],
    [999_999, 'under-1mb'],
    [1_000_000, '1-5mb'],
    [24_999_999, '10-25mb'],
    [50_000_000, '50-100mb'],
    [250_000_000, 'over-100mb'],
    [Number.NaN, 'under-1mb'],
  ] as const)('puts %d bytes in %s', (bytes, band) => {
    expect(sizeBandOf(bytes)).toBe(band);
  });

  it.each([
    ['/', 'home'],
    ['/merge-pdf', 'merge-pdf'],
    ['/merge-pdf/', 'merge-pdf'],
    ['/merge-pdf/extra', 'other'],
    ['/my-bank-statement', 'other'],
  ] as const)('reads the path %s as the route %s', (path, route) => {
    expect(routeIdOf(path)).toBe(route);
  });

  it('distinguishes free-tier limits from paid-tier ones (FR-715)', () => {
    expect(quotaTierOf('anonymous-daily')).toBe('free');
    expect(quotaTierOf('free-tier')).toBe('free');
    expect(quotaTierOf('subscription')).toBe('paid');
    expect(quotaTierOf('organization')).toBe('paid');
    expect(quotaTierOf('api-key')).toBe('paid');
  });

  it('refuses an account reference shaped like an address, a name or a file', () => {
    expect(asAccountRef('acct_8f3k2m9q')).toBe('acct_8f3k2m9q');
    expect(asAccountRef('someone@example.com')).toBeUndefined();
    expect(asAccountRef('Jane Doe')).toBeUndefined();
    expect(asAccountRef('contract.pdf')).toBeUndefined();
  });

  it('reads only real days', () => {
    expect(parseIsoDay('2027-01-02')).toBe('2027-01-02');
    expect(parseIsoDay('2027-02-30')).toBeUndefined();
    expect(parseIsoDay('yesterday')).toBeUndefined();
  });
});
