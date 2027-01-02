/**
 * The per-client batch limit — a token bucket, in memory.
 *
 * With a clock passed in, so a minute passes in a line.
 */

import { describe, expect, it } from 'vitest';

import { RATE_WINDOW_MS, RateLimiter } from './limiter.js';

const CLIENT = 'ipv4 203.0.113.7'; // config-exempt: a documentation address (RFC 5737), the unit under test
const OTHER = 'ipv4 203.0.113.8'; // config-exempt: a documentation address (RFC 5737), the unit under test

describe('RateLimiter', () => {
  it('admits a burst up to the limit, then refuses with when to try again', () => {
    const limiter = new RateLimiter();
    for (let sent = 0; sent < 60; sent += 1) expect(limiter.admit(CLIENT, 60, 0)).toEqual({ admitted: true });
    // Sixty a minute is one a second: the next one is a second away.
    expect(limiter.admit(CLIENT, 60, 0)).toEqual({ admitted: false, retryAfterMs: 1_000 });
  });

  it('refills continuously, so a steady sender is held to the rate and no more', () => {
    const limiter = new RateLimiter();
    for (let sent = 0; sent < 60; sent += 1) limiter.admit(CLIENT, 60, 0);
    expect(limiter.admit(CLIENT, 60, 999).admitted).toBe(false);
    // One a second: a token a second later, and then none until the next.
    expect(limiter.admit(CLIENT, 60, 1_000).admitted).toBe(true);
    expect(limiter.admit(CLIENT, 60, 1_000).admitted).toBe(false);
    expect(limiter.admit(CLIENT, 60, 3_000).admitted).toBe(true);
    expect(limiter.admit(CLIENT, 60, 3_000).admitted).toBe(true);
    expect(limiter.admit(CLIENT, 60, 3_000).admitted).toBe(false);
  });

  it('counts each client on its own', () => {
    const limiter = new RateLimiter();
    limiter.admit(CLIENT, 1, 0);
    expect(limiter.admit(CLIENT, 1, 0).admitted).toBe(false);
    expect(limiter.admit(OTHER, 1, 0).admitted).toBe(true);
  });

  it('does not let refused requests dig a client deeper into debt', () => {
    const limiter = new RateLimiter();
    limiter.admit(CLIENT, 60, 0);
    for (let tries = 0; tries < 100; tries += 1) limiter.admit(CLIENT, 1, 0);
    // A flood of refusals costs nothing extra: one token at one a minute is a minute away.
    expect(limiter.admit(CLIENT, 1, RATE_WINDOW_MS).admitted).toBe(true);
  });

  it('caps what a client saved up when the limit is lowered', () => {
    const limiter = new RateLimiter();
    limiter.admit(CLIENT, 1_000, 0);
    expect(limiter.admit(CLIENT, 2, 1).admitted).toBe(true);
    expect(limiter.admit(CLIENT, 2, 1).admitted).toBe(true);
    expect(limiter.admit(CLIENT, 2, 1).admitted).toBe(false);
  });

  it('forgets a client once it has been quiet for a whole window', () => {
    const limiter = new RateLimiter();
    for (let client = 0; client < 1_000; client += 1) limiter.admit(`ipv4 client-${client}`, 10, 0);
    expect(limiter.tracked).toBe(1_000);
    limiter.admit(CLIENT, 10, RATE_WINDOW_MS);
    expect(limiter.tracked).toBe(1);
  });

  it('keeps a client that is still sending when it prunes the others', () => {
    const limiter = new RateLimiter();
    limiter.admit(OTHER, 10, 0);
    limiter.admit(CLIENT, 10, 0);
    limiter.admit(CLIENT, 10, RATE_WINDOW_MS - 1);
    limiter.admit(CLIENT, 10, RATE_WINDOW_MS);
    expect(limiter.tracked).toBe(1);
  });
});
