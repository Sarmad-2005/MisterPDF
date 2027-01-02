/**
 * Pages the site serves that are not tools, and what they say per tier — DC-02, DP-02.
 *
 * One place for their paths, because three things name each of them: the page file, the
 * links to it, and the sitemap. A path written out in each is a link that stops working the
 * day one of them is renamed.
 */

import type { StringId, ToolTier } from '@misterpdf/core';

/**
 * Where each tool processes a file (DP-02). The file is `pages/privacy.astro`, and no
 * registry entry may take the slug: `routes.test.ts` asserts both.
 */
export const HANDLING_PATH = '/privacy';

/** What the index and the handling page say about the tools in one tier. */
export interface TierStatement {
  /** Beside each tool on the index. */
  readonly label: StringId;
  /** Over the tier's list on the handling page; takes `{count}`. */
  readonly heading: StringId;
  readonly body: StringId;
}

/** The tiers in the order the handling page states them: on the device first. */
export const TOOL_TIERS: readonly ToolTier[] = ['client', 'server', 'ai'];

/**
 * Per tier, because the claim differs by tier and DP-02 requires it stated precisely.
 *
 * Keyed by every `ToolTier`, so a tier cannot be forgotten by the type. The AI tier has no
 * statement because it has no tools: what it sends is neither of the two statements below
 * (FR-301 sends extracted text, and never the file), and words for a tier that does not exist
 * are words nobody has checked. `routes.test.ts` fails when a registry entry's tier has no
 * statement, which is when they are owed.
 */
export const TIER_STATEMENTS: Readonly<Record<ToolTier, TierStatement | undefined>> = {
  client: { label: 'site.tier.client', heading: 'handling.client.heading', body: 'handling.client.body' },
  server: { label: 'site.tier.server', heading: 'handling.server.heading', body: 'handling.server.body' },
  ai: undefined,
};
