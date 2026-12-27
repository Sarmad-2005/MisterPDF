/**
 * The tool registry — INV-5, FR-500, FR-503, DC-02.
 *
 * The single source of truth for which tools exist. Routes, navigation, the sitemap and
 * per-route metadata are generated from this list, so adding a tool is adding an entry
 * here and a tool module: it touches no routing code. A test fails on any mismatch in
 * either direction — an entry with no route, a route with no entry.
 *
 * ## What an entry holds, and what it does not
 *
 * Structural facts only. Every field below is read by something: the path by routing, the
 * canonical URL and the sitemap; the tier by the indicator UI-09 requires; the accepted
 * formats by intake validation and by the `UnsupportedFormat` error that rejection
 * produces; the minimum by the affordance that tells someone they need a second file.
 *
 * No prose. The words a visitor reads are catalogue entries keyed from the identifier —
 * `tool.merge-pdf.title`, `tool.merge-pdf.faq.1.answer` — because UI-11 requires Urdu to
 * be addable without a code change, and because deriving the keys rather than listing them
 * means a new entry produces missing-key compile errors in `en.ts` instead of a route
 * that renders blanks.
 *
 * No React component, no tool module, no worker URL. Those live in `apps/web`, which is
 * the only place that knows what a bundle is. `packages/core` is a leaf and stays one.
 */

import type { FormatId } from '../errors/kinds.js';
import type { RegisteredToolId } from './ids.js';

/**
 * Which tier performs the work.
 *
 * Read by the interface, not only recorded: UI-09 requires client-side tools to display a
 * persistent indicator that the file is not uploaded, and that indicator must not appear
 * on a route where it would be false. A boolean named `isClientSide` would do the same job
 * today and be wrong the moment the AI tier arrives (FR-300), which is neither of the
 * other two.
 */
export type ToolTier = 'client' | 'server' | 'ai';

/** One tool, as the product ships it. */
export interface ToolRegistryEntry {
  readonly id: RegisteredToolId;
  /**
   * The route, flat at the domain root — DC-02, which is a search-keyword decision rather
   * than a style one. Typed as a template literal so that a missing leading slash does not
   * compile; the test checks the rest, which is that there is no second segment.
   */
  readonly path: `/${string}`;
  readonly tier: ToolTier;
  /**
   * What intake accepts, by content inspection rather than by extension (FR-220).
   *
   * Doubles as the `accepted` list in the `UnsupportedFormat` error a rejection produces,
   * so the formats a route advertises and the formats its rejection message names cannot
   * drift apart.
   */
  readonly acceptedFormats: readonly FormatId[];
  /**
   * The fewest documents the operation is meaningful for.
   *
   * FR-101 says "two or more", and this is how the interface knows to say so rather than
   * offering a merge of one file that would silently copy it. Not an error kind: a
   * selection that is not finished yet is a state, not a failure (UI-10).
   */
  readonly minimumDocuments: number;
}

/**
 * Every tool route.
 *
 * Two entries, because two tools are built. The specification lists forty-one and
 * `docs/SRS.md` is the register of the plan; this is the register of what exists. An id
 * here with no route behind it fails the mismatch test, which is the point of having one.
 */
export const TOOL_REGISTRY: readonly ToolRegistryEntry[] = Object.freeze([
  Object.freeze({
    id: 'merge-pdf',
    path: '/merge-pdf',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 2,
  }),
  // FR-102. `minimumDocuments: 1` is the whole of what this entry says differently from
  // the one above, and it is doing real work: the affordance that tells a merge user to
  // add a second file must not appear here, where one document is the operation. The
  // output count is not expressible in this shape at all — split produces as many
  // documents as the options ask for — which is the registry describing intake rather
  // than describing a tool.
  Object.freeze({
    id: 'split-pdf',
    path: '/split-pdf',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
  }),
]);

/**
 * Find a tool by its identifier.
 *
 * Returns `undefined` rather than throwing. The callers are a route builder and a test,
 * both of which are better served by a value they can assert on than by an exception that
 * would have to be caught to say anything useful about what was missing.
 */
export function findTool(id: string): ToolRegistryEntry | undefined {
  return TOOL_REGISTRY.find((entry) => entry.id === id);
}
