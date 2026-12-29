/**
 * Rendering a web page or pasted HTML to PDF — FR-207, under SEC-06.
 *
 * SEC-06 shapes this interface more than FR-207 does. A renderer that fetches whatever an
 * address or a pasted `<img src>` names will be pointed at internal services and cloud
 * metadata endpoints, which is how comparable products have been breached, so the
 * renderer fetches only from hosts on an allowlist and never from a private or link-local
 * address. The allowlist is the adapter's, from configuration; a caller cannot widen it
 * per request. Both adapters apply the same rule through `address-policy.ts`, so the rule is
 * tested without a browser and the fake refuses what the real adapter refuses.
 */

import type { Engine, EngineCall, EngineOutcome } from './engine.js';

/** What to render: markup the user pasted, or an address to fetch. */
export type RenderSource =
  | { readonly kind: 'markup'; readonly html: string }
  | { readonly kind: 'address'; readonly url: string };

export type RenderPageSize = 'a4' | 'letter';

export interface RenderRequest {
  readonly source: RenderSource;
  /** The paper size, unless the page's own CSS asks for one with `@page`. */
  readonly pageSize: RenderPageSize;
  readonly orientation: 'portrait' | 'landscape';
  /** Print background colours and images, as a screen shows them. */
  readonly backgrounds: boolean;
}

export interface HtmlRenderer extends Engine {
  readonly capability: 'html-render';
  /**
   * The rendered PDF.
   *
   * An address whose host is not on the allowlist, or that names a private or link-local
   * address, fails `InvalidInput` with expectation `web-address` before anything is
   * fetched. A resource the page asks for from anywhere else is not fetched, and the page
   * renders without it — the same thing a reader with that site blocked would see.
   */
  render(request: RenderRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
}
