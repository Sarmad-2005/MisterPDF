/**
 * What the ingestion route needs from the analytics service, and nothing more — INV-3.
 *
 * Declared here rather than imported, for the reason `jobs-port.ts` gives: a route's import
 * graph ends at this file, so it never reaches the store. The entry point hands the real
 * service in, and the compiler checks there that it fits.
 */

export interface AnalyticsPort {
  /**
   * May this client send a batch now? Asked before the body is read. `client` is the unit
   * `clientUnit` reduces an address to; the service holds it in memory only.
   */
  admit(client: string): { readonly admitted: true } | { readonly admitted: false; readonly retryAfterMs: number };
  /** A decoded request body. `undefined` when it was not a batch at all. */
  ingest(body: unknown): { readonly accepted: number; readonly rejected: number } | undefined;
}

export interface AnalyticsRouteSettings {
  /** The largest body read (`ANALYTICS_MAX_BATCH_EVENTS`, as bytes). Past it, the batch is refused unread. */
  readonly maxBodyBytes: number;
}
