/**
 * How 41 tools stay navigable — INV-5, DC-03, FR-500.
 *
 * A tool's category is the one field on a registry entry that exists for the *set* rather
 * than for the tool. Everything else an entry carries describes how that tool behaves; this
 * describes where it sits among the other forty, which is the question a visitor who
 * arrived for one tool and has a second problem is actually asking.
 *
 * Read by the tools index, which groups by it, and by navigation. Nothing else: a category
 * is not a route segment. DC-02 requires tool routes to be flat at the domain root, so
 * `/merge-pdf` and never `/organise/merge-pdf` — the grouping is a reading aid, not an
 * address, and a category that leaked into a path would change every URL in the sitemap the
 * day somebody reclassified a tool.
 *
 * ## Why this list is complete and `TOOL_IDS` is not
 *
 * `ids.ts` deliberately lists only the tools that exist, on the grounds that naming the
 * other thirty-nine would make the registry assert something false. The opposite is true
 * here, and the difference is worth stating because the two files look like they should
 * follow the same rule.
 *
 * A tool id is a claim that a thing exists and can be used. A category is a classification
 * of the specification, which is written, approved and complete: the 41 tools in
 * `docs/SRS.md` fall into these seven groups today, and each group below names the
 * requirement range it covers. An empty category is therefore not a lie — it is a part of
 * the specification nothing has been built for yet, which is a fact about progress rather
 * than a false claim about the product. The index renders only the categories that have
 * tools, so an empty one is invisible rather than an empty heading.
 *
 * The practical argument is the same one INV-5 makes everywhere else: deciding a tool's
 * category at the moment it is built is deciding it thirty-nine times, inconsistently. The
 * taxonomy is cheaper to argue about once, here, than to discover in a navigation menu.
 */

/**
 * Every category, in the order the index presents them.
 *
 * Ordered by how close the group is to the reason people arrive: page operations are the
 * bulk of search traffic and the bulk of FR-100, conversion is the highest-demand single
 * operation (ASM-05), and the AI tier is a subscriber feature nobody lands on cold.
 */
export const TOOL_CATEGORIES = [
  /** FR-101 to FR-107: merge, split, remove, extract, organize, rotate, crop. */
  'organise',
  /** FR-108 to FR-110, FR-118 to FR-121: page numbers, watermark, header and footer, sign, forms, flatten, metadata. */
  'edit',
  /** FR-111 to FR-113, FR-201 to FR-209: images to and from PDF, the Office formats, OCR, PDF/A. */
  'convert',
  /** FR-114, FR-123 to FR-125: images out, text out, Markdown out, comparison. */
  'extract',
  /** FR-116, FR-117, FR-122: protect, unlock, redact. FR-122 is safety-critical. */
  'secure',
  /** FR-115, FR-210: compress and repair. Both are about the file rather than its content. */
  'optimise',
  /** FR-300 to FR-304: the AI tier, which is the only group with a metered external cost. */
  'assist',
] as const;

/** Where a tool sits among the other forty. */
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];
