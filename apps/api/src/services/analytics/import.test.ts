/**
 * Reading an advertising network's report — FR-712.
 *
 * The two conversions worth getting exactly right: a page to the route it is, and a decimal
 * to micro-units without floating-point drift.
 */

import { describe, expect, it } from 'vitest';

import { adRevenueRowOf, microsOf } from './import.js';

describe('microsOf', () => {
  it.each([
    ['3.42', 3_420_000],
    ['0.000001', 1],
    ['12', 12_000_000],
    ['0.1', 100_000],
    [0.1, 100_000],
    [2.675, 2_675_000],
  ] as const)('reads %s as %d micro-units', (value, micros) => {
    expect(microsOf(value)).toBe(micros);
  });

  it.each(['-1', '1.0000001', '1,000.00', 'abc', '', null, Number.NaN, -0.5])('refuses %s', (value) => {
    expect(microsOf(value)).toBeUndefined();
  });
});

describe('adRevenueRowOf', () => {
  const row = (page: string) =>
    JSON.stringify({ day: '2027-01-15', page, impressions: 1_200, revenue: '3.42', currency: 'USD' });

  it('reduces a page to the route it is', () => {
    expect(adRevenueRowOf(row('/merge-pdf'))).toEqual({
      day: '2027-01-15',
      route: 'merge-pdf',
      impressions: 1_200,
      revenueMicros: 3_420_000,
      currency: 'USD',
    });
    expect(adRevenueRowOf(row('/merge-pdf/?utm_source=x'))?.route).toBe('merge-pdf');
    expect(adRevenueRowOf(row('https://misterpdf.example/split-pdf#faq'))?.route).toBe('split-pdf'); // config-exempt: a report row's page, never fetched
    expect(adRevenueRowOf(row('/'))?.route).toBe('home');
    expect(adRevenueRowOf(row('/privacy'))?.route).toBe('other');
  });

  it('refuses a row it cannot account for', () => {
    expect(adRevenueRowOf('not json')).toBeUndefined();
    expect(adRevenueRowOf(JSON.stringify({ day: '2027-02-30', page: '/', impressions: 1, revenue: '1', currency: 'USD' }))).toBeUndefined();
    expect(adRevenueRowOf(JSON.stringify({ day: '2027-01-15', page: '/', impressions: 1, revenue: '1', currency: 'XYZ' }))).toBeUndefined();
    expect(adRevenueRowOf(JSON.stringify({ day: '2027-01-15', page: '/', impressions: 1.5, revenue: '1', currency: 'USD' }))).toBeUndefined();
  });
});
