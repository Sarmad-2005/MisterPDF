/**
 * Reading an advertising network's revenue report — FR-712.
 *
 * The network reports revenue by page and by day, after the fact, in its own units: a page
 * URL rather than a route, and money as a decimal in its reporting currency. This turns one
 * row of that into an `AdRevenueRecord`, reducing the page to the route it is (so a URL
 * with a query string or a trailing slash lands on its tool) and the decimal to integer
 * micro-units without passing it through floating point where it arrived as text.
 *
 * The input is JSON lines — one object per line — because every network's export can be
 * turned into that with a line of `jq`, and a format of our own would be a second format to
 * document. The expected fields are:
 *
 *   {"day": "2027-01-01", "page": "/merge-pdf", "impressions": 1200, "revenue": "3.42", "currency": "USD"}
 *
 * `page` may be a path or a whole URL; only its path is read, and only as far as `routeIdOf`
 * reads it. Nothing in a report row is stored except what the record holds.
 */

import {
  isAmount,
  isCurrencyCode,
  parseIsoDay,
  routeIdOf,
  type AdRevenueRecord,
} from '@misterpdf/core';

const MICROS_PER_UNIT = 1_000_000; // config-exempt: unit conversion, not a tunable limit
const DECIMAL = /^(\d{1,12})(?:\.(\d{1,6}))?$/;

/** A non-negative decimal amount as micro-units, exactly when it arrived as text. */
export function microsOf(value: unknown): number | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return undefined;
    const micros = Math.round(value * MICROS_PER_UNIT);
    return Number.isSafeInteger(micros) ? micros : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const match = DECIMAL.exec(value.trim());
  if (match === null) return undefined;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(6, '0'));
  const micros = whole * MICROS_PER_UNIT + fraction;
  return Number.isSafeInteger(micros) ? micros : undefined;
}

/** The path of a page, whether it arrived as a path or a URL. */
function pathOf(page: string): string | undefined {
  if (page.startsWith('/')) return page.split(/[?#]/)[0];
  try {
    return new URL(page).pathname;
  } catch {
    return undefined;
  }
}

/** One report row, or `undefined` if it is not one. */
export function adRevenueRowOf(line: string): AdRevenueRecord | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Readonly<Record<string, unknown>>;
  const day = typeof row['day'] === 'string' ? parseIsoDay(row['day']) : undefined;
  const path = typeof row['page'] === 'string' ? pathOf(row['page']) : undefined;
  const impressions = row['impressions'];
  const revenueMicros = microsOf(row['revenue']);
  const currency = row['currency'];
  if (day === undefined || path === undefined || !isAmount(impressions) || revenueMicros === undefined) return undefined;
  if (!isCurrencyCode(currency)) return undefined;
  return { day, route: routeIdOf(path), impressions, revenueMicros, currency };
}
