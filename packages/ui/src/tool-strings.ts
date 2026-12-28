/**
 * The per-tool words a shared component renders — D-16, UI-11.
 *
 * Three components in this package take their text as `StringId`s rather than reading the
 * catalogue themselves: the selection list's heading, the progress report's stage names, and
 * the result screen's heading and summary. Each of those is a sentence that names the
 * operation, and each of them read merge's sentence on every route until D-16, because merge
 * was the only tool when they were written.
 *
 * This is the one place that turns a registry identifier into that set of keys. It belongs
 * here rather than in each island for the reason every other shared thing does: a fortieth
 * tool should get the correspondence for free, and five islands assembling the same object by
 * hand is five chances to point `assemble` at `process`.
 *
 * ## Why these functions and not a `<ToolStrings>` context
 *
 * Because the components already take props, and a context would make the words ambient — a
 * component could then render a tool's heading without its caller having said which tool, and
 * the island mounting two tools on one page (which nothing does today, and the programmatic
 * interface may) would have no way to say so. The props are the honest version.
 *
 * None of this is a cast. `toolUiStringId` returns the template literal union, `StringId`
 * includes it, and a suffix that is not in `TOOL_UI_SUFFIXES` does not compile — which is the
 * difference between a missing key being a build failure and being a blank heading in
 * production.
 */

import { toolStringId, toolUiStringId, type RegisteredToolId, type StringId } from '@misterpdf/core';

import type { ProgressStrings } from './progress/ProgressReport.js';
import type { ResultStrings } from './result/ResultDelivery.js';

/** The label on a tool's one primary action (UI-01). */
export function toolActionId(id: RegisteredToolId): StringId {
  return toolStringId(id, 'action');
}

/** The heading over the chosen files, which names the operation (UI-07). */
export function toolSelectionHeadingId(id: RegisteredToolId): StringId {
  return toolUiStringId(id, 'selection.heading');
}

/**
 * What each stage of this tool's run is called — UI-04.
 *
 * `load` is shared and the other two are not: reading files is reading files, while what is
 * being done to the pages and what is being built are the operation itself.
 */
export function toolProgressStrings(id: RegisteredToolId): ProgressStrings {
  return Object.freeze({
    load: 'progress.stage.load',
    process: toolUiStringId(id, 'progress.stage.process'),
    assemble: toolUiStringId(id, 'progress.stage.assemble'),
  });
}

/**
 * The words on this tool's result screen — UI-05.
 *
 * `count` picks the plural form. Which count is the tool's business — merge counts what went
 * in, split counts what came out — so it arrives as an argument rather than being read off
 * the documents here.
 *
 * `overrides` is how a tool that has a better word for its own route supplies one without
 * every other tool needing a key for it. Split overrides the two it has reason to: its
 * "Download all" says no ZIP, because on that route an archive is a delivery option the user
 * has already chosen, and starting over is starting over with another file.
 */
export function toolResultStrings(
  id: RegisteredToolId,
  count: number,
  overrides: Partial<ResultStrings> = {},
): ResultStrings {
  return Object.freeze({
    heading: toolUiStringId(id, 'result.heading'),
    summary: toolUiStringId(id, count === 1 ? 'result.summary.one' : 'result.summary.other'),
    download: 'result.download',
    downloadAll: 'result.download-all',
    startOver: 'result.start-over',
    ...overrides,
  });
}
