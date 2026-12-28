/**
 * The words a registry entry points at — INV-5, FR-502, FR-503, UI-11.
 *
 * A tool's display name, its description, its search-result title and its meta description
 * are all part of what the registry declares about a tool. None of them is stored *on* the
 * entry, and that is the one piece of apparent indirection in the registry worth explaining
 * rather than removing.
 *
 * UI-11 requires that Urdu can be added without a code change, which only holds while the
 * catalogue is the single place text lives. A `name: 'Merge PDF'` field on a registry entry
 * would be the second place — a sentence in a structural table, invisible to the catalogue's
 * completeness type, and therefore the first thing to go untranslated. So an entry declares
 * its identifier and the words are derived from it: `tool.merge-pdf.heading` is the display
 * name, and a tool that has not got one does not compile.
 *
 * What this file adds is the derivation, typed. Before it, four route templates each wrote
 * `` `tool.${tool.id}.${suffix}` as StringId `` — a cast, which is exactly the thing that
 * makes a missing key a runtime blank instead of a compile error, since a cast will happily
 * manufacture an identifier the catalogue has never heard of.
 *
 * ## Where the field list lives
 *
 * Here, as one array, rather than as twenty hand-written union members in
 * `../strings/ids.ts`. The union is built from it, so adding a suffix produces a missing key
 * in `en.ts` per tool, and removing one makes every reader of it stop compiling. This file
 * imports nothing from `../strings`, deliberately: `strings/ids.ts` imports *this*, and
 * `import/no-cycle` is an error.
 */

import type { RegisteredToolId } from './ids.js';

/**
 * Every piece of explanatory content a tool route carries — FR-502, FR-503.
 *
 * The four the specification names individually, and the page content around them:
 *
 *   - `heading` is the tool's display name, the one a visitor and the index both read.
 *   - `summary` is its description, in the index and under the heading.
 *   - `title` is the search-result title and `meta-description` the search-result
 *     description (FR-503). Both are user-facing text, which is why they are catalogue
 *     entries and not registry fields.
 *
 * The rest is FR-502's substance: a route that is a heading, a file picker and a button
 * passes review, reads as finished, and gets the advertising property rejected for thin
 * content some months later.
 */
export const TOOL_CONTENT_SUFFIXES = [
  // Document metadata (FR-503).
  'title',
  'meta-description',
  // The page itself.
  'heading',
  'summary',
  // The label on the one primary action (UI-01). Per tool rather than shared: "Start" is
  // not what a mass-market utility puts on its only button.
  'action',
  'steps.heading',
  'steps.1',
  'steps.2',
  'steps.3',
  'about.heading',
  'about.body',
  // The privacy claim, stated in prose on the page as well as in the running indicator.
  // FR-100 is the product's differentiator; a route that does not say so wastes it.
  'privacy.heading',
  'privacy.body',
  // Questions and answers, which are both page content and FAQPage structured data
  // (FR-503).
  'faq.heading',
  'faq.1.question',
  'faq.1.answer',
  'faq.2.question',
  'faq.2.answer',
  'faq.3.question',
  'faq.3.answer',
] as const;

/** One piece of a tool route's content. */
export type ToolContentSuffix = (typeof TOOL_CONTENT_SUFFIXES)[number];

/**
 * A catalogue key for a tool's content.
 *
 * Every combination exists, which is the point: `StringCatalogue` is
 * `Record<StringId, string>`, so a tool in the registry without all twenty keys is a
 * catalogue that does not compile.
 */
export type ToolContentStringId = `tool.${RegisteredToolId}.${ToolContentSuffix}`;

/**
 * The interface copy that changes with the operation — D-16.
 *
 * A second, much smaller product beside the content one, and the distinction between them is
 * what a reader is looking at. `TOOL_CONTENT_SUFFIXES` is the *page*: the heading, the
 * explanation, the answered questions — words a visitor reads before deciding to use the
 * tool. These are the *controls*, rendered by components in `packages/ui` that every tool
 * shares, where the words nonetheless have to name what this particular tool is doing.
 *
 * ## Why these six and not the whole interface
 *
 * Because most of the interface genuinely does not change with the operation, and keying it
 * per tool would be forty-one copies of "Download" — forty-one chances for one of them to go
 * untranslated (UI-11), which is the cost this list is deliberately avoiding. What is here is
 * the set where a shared component would otherwise render one tool's sentence on another
 * tool's route:
 *
 *   - `selection.heading` names the operation over the chosen files. It read "Files to merge"
 *     on every route, and Split PDF declared a parallel `split.file.heading` rather than
 *     reword it — which is the duplication D-16 was raised about.
 *   - `progress.stage.process` and `progress.stage.assemble` say what is being done and what
 *     is being built. "Building the finished file" is singular, and split builds many.
 *   - `result.heading` and the two `result.summary` variants are the sentence about what came
 *     out. "Merged {count} files into one document" is merge's, and nothing else's.
 *
 * `progress.stage.load` stays shared: reading files is reading files. So do the controls
 * around them — cancel, remove, move up, download — which describe the mechanics of a
 * component rather than the operation it is serving.
 *
 * Both summary variants are required of every tool, including the ones that can only ever
 * produce one document. A plural form nobody reaches is one sentence a translator writes
 * once; a missing one is "Split into 1 files" on somebody's phone.
 */
export const TOOL_UI_SUFFIXES = [
  'selection.heading',
  'progress.stage.process',
  'progress.stage.assemble',
  'result.heading',
  'result.summary.one',
  'result.summary.other',
] as const;

/** One piece of a tool's interface copy. */
export type ToolUiSuffix = (typeof TOOL_UI_SUFFIXES)[number];

/** A catalogue key for interface copy that changes with the operation. */
export type ToolUiStringId = `tool.${RegisteredToolId}.ui.${ToolUiSuffix}`;

/**
 * The catalogue key holding one piece of a tool's content.
 *
 * Typed rather than interpolated at the call site. The return type is the template literal
 * union itself, which `StringId` includes, so a route reads the catalogue without a cast and
 * a mistyped suffix is a compile error rather than an empty heading in production.
 */
export function toolStringId<Suffix extends ToolContentSuffix>(
  id: RegisteredToolId,
  suffix: Suffix,
): `tool.${RegisteredToolId}.${Suffix}` {
  return `tool.${id}.${suffix}`;
}

/**
 * The catalogue key holding one piece of a tool's interface copy.
 *
 * The `.ui.` segment is the whole difference from `toolStringId`, and it is worth having:
 * `tool.split-pdf.heading` is what the page calls the tool and `tool.split-pdf.ui.result.heading`
 * is what the result screen says afterwards, which are different sentences that would
 * otherwise be one key apart by accident.
 */
export function toolUiStringId<Suffix extends ToolUiSuffix>(
  id: RegisteredToolId,
  suffix: Suffix,
): `tool.${RegisteredToolId}.ui.${Suffix}` {
  return `tool.${id}.ui.${suffix}`;
}
