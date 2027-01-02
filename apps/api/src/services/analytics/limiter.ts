/**
 * How many analytics batches one client may send — a token bucket per client, in memory.
 *
 * The ingestion route is unauthenticated by necessity: every visitor's browser posts to it.
 * Without a limit, one script in a loop can fill the analytics store, skew every report,
 * and spend the server's time decoding batches nobody collected. This bounds each client
 * to a number of batches a minute, refilled continuously, so a burst is allowed up to the
 * limit and a steady flood is held to it.
 *
 * ## Why in memory, and not in the store
 *
 * The ingestion route keeps nothing about a request (INV-6, FR-724): no address, no user
 * agent, and no column in the analytics store for either. A limiter whose counters lived in
 * the store would be a table of client addresses — hashed, perhaps, but an IPv4 address's
 * hash is reversed by trying all four billion of them. So the counters live here, in this
 * process, for as long as a client is sending and a minute after, and are never written,
 * logged or returned.
 *
 * The cost is that each server process keeps its own buckets, so N processes behind a load
 * balancer admit up to N times the limit from one client. That is the right trade for this
 * endpoint: it is a flood guard for a measurement, not a quota anyone is billed against, and
 * the figure is set with the number of processes in mind. The limit itself is shared: the
 * operator's setting is read from the store on each request, so a change holds everywhere
 * at once (DC-09).
 *
 * ## Bounded memory
 *
 * A bucket untouched for a whole window has refilled to full and is indistinguishable from
 * no bucket at all, so it is dropped. Buckets are kept in the order they were last touched,
 * so dropping them is a walk from the front that stops at the first one still in use:
 * memory is bounded by the clients active in the last minute, and pruning costs nothing per
 * request beyond the buckets it removes.
 */

/** The window the limit is expressed over. Part of the unit, not a tunable. */
export const RATE_WINDOW_MS = 60_000;

export type Admission = { readonly admitted: true } | { readonly admitted: false; readonly retryAfterMs: number };

interface Bucket {
  tokens: number;
  at: number;
}

export class RateLimiter {
  /** Least recently touched first: every admission moves its client to the end. */
  private readonly buckets = new Map<string, Bucket>();

  /** How many clients are being tracked. For the suites, which assert that it shrinks. */
  get tracked(): number {
    return this.buckets.size;
  }

  /**
   * Spend one of `client`'s batches, if it has one.
   *
   * `limit` is passed on each call rather than held, so the operator's setting applies from
   * the next request. A lowered limit caps what a client has saved up at the new figure.
   */
  admit(client: string, limit: number, now: number): Admission {
    this.prune(now);
    const perMs = limit / RATE_WINDOW_MS;
    const previous = this.buckets.get(client);
    const tokens = previous === undefined ? limit : Math.min(limit, previous.tokens + (now - previous.at) * perMs);
    this.buckets.delete(client);
    if (tokens >= 1) {
      this.buckets.set(client, { tokens: tokens - 1, at: now });
      return { admitted: true };
    }
    this.buckets.set(client, { tokens, at: now });
    return { admitted: false, retryAfterMs: Math.ceil((1 - tokens) / perMs) };
  }

  /** Drop buckets idle for a whole window: they have refilled, and say nothing. */
  private prune(now: number): void {
    for (const [client, bucket] of this.buckets) {
      if (now - bucket.at < RATE_WINDOW_MS) return;
      this.buckets.delete(client);
    }
  }
}
