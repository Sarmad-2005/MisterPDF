/**
 * Every user-facing string in MisterPDF is keyed by one of these identifiers — UI-11,
 * MNT-04.
 *
 * No user-facing text is written inline anywhere else. A lint rule fails the build on
 * sentence-shaped literals outside this directory, and the reason is not tidiness: UI-11
 * requires that Urdu can be added without a code change. That only holds if the catalogue
 * is the single place text lives, so a component takes a `StringId` and never a sentence.
 *
 * Several of the unions below are built from the error taxonomy with template literal
 * types. That is deliberate: adding a format or an input expectation produces a missing
 * catalogue key, which is a compile error in `en.ts`, so a new enumerated value cannot
 * ship without the words to describe it.
 */

import type {
  FormatId,
  InputExpectation,
  NetworkPhase,
  UnauthorizedReason,
} from '../errors/kinds.js';
import type { RegisteredToolId } from '../registry/ids.js';

/** Cause and corrective action for each error kind (UI-10). */
export type ErrorStringId =
  | 'error.invalid-input.cause'
  | 'error.invalid-input.action'
  | 'error.unsupported-format.cause'
  | 'error.unsupported-format.cause-unknown'
  | 'error.unsupported-format.action'
  | 'error.file-too-large.cause'
  | 'error.file-too-large.action'
  | 'error.password-required.cause'
  | 'error.password-required.action'
  | 'error.password-incorrect.cause'
  | 'error.password-incorrect.action'
  | 'error.corrupt-document.cause'
  | 'error.corrupt-document.action'
  | 'error.out-of-memory.cause'
  | 'error.out-of-memory.action'
  | 'error.timeout.cause'
  | 'error.timeout.action'
  | 'error.rate-limited.cause'
  | 'error.rate-limited.action'
  | 'error.quota-exceeded.cause'
  | 'error.quota-exceeded.action-anonymous'
  | 'error.quota-exceeded.action-account'
  | 'error.engine-failure.cause'
  | 'error.engine-failure.action'
  | 'error.network-failure.cause'
  | 'error.network-failure.action'
  | `error.unauthorized.cause.${UnauthorizedReason}`
  | `error.unauthorized.action.${UnauthorizedReason}`
  | 'error.internal.cause'
  | 'error.internal.action';

/** Human labels for enumerated values that appear inside a message. */
export type LabelStringId =
  | `label.input.${InputExpectation}`
  | `label.format.${FormatId}`
  | `label.network-phase.${NetworkPhase}`;

/**
 * Quantities with their units. Separate entries per plural category, because "1 seconds"
 * is the sort of thing a utility gets wrong in front of millions of people.
 */
export type UnitStringId =
  | 'unit.megabytes'
  | 'unit.seconds.one'
  | 'unit.seconds.other'
  | 'unit.minutes.one'
  | 'unit.minutes.other';

/** Joining a list of values into prose. Both are language-dependent. */
export type ListStringId = 'list.separator' | 'list.final-separator';

/**
 * The explanatory content of a tool route — FR-502, FR-503.
 *
 * Every key is built from `RegisteredToolId`, so adding a tool to the registry produces
 * fourteen missing catalogue keys and `en.ts` stops compiling until the words exist. That
 * is the intended pressure. FR-502 requires each route to carry unique explanatory content
 * "of substance sufficient to satisfy advertising network content policy", and a route
 * shipped with a heading and nothing else is the failure mode: it passes review, reads as
 * finished, and gets the advertising property rejected months later for thin content.
 *
 * This is also why page copy is in the catalogue rather than in the route template. A
 * `<title>` and a meta description are user-facing text, and UI-11 requires Urdu to be
 * addable without a code change — which does not hold if half the words a visitor reads
 * live in markup.
 */
export type ToolContentStringId =
  // Document metadata (FR-503).
  | `tool.${RegisteredToolId}.title`
  | `tool.${RegisteredToolId}.meta-description`
  // The page itself.
  | `tool.${RegisteredToolId}.heading`
  | `tool.${RegisteredToolId}.summary`
  // The label on the one primary action (UI-01). Per tool rather than shared: "Start" is
  // not what a mass-market utility puts on its only button.
  | `tool.${RegisteredToolId}.action`
  | `tool.${RegisteredToolId}.steps.heading`
  | `tool.${RegisteredToolId}.steps.1`
  | `tool.${RegisteredToolId}.steps.2`
  | `tool.${RegisteredToolId}.steps.3`
  | `tool.${RegisteredToolId}.about.heading`
  | `tool.${RegisteredToolId}.about.body`
  // The privacy claim, stated in prose on the page as well as in the running indicator.
  // FR-100 is the product's differentiator; a route that does not say so wastes it.
  | `tool.${RegisteredToolId}.privacy.heading`
  | `tool.${RegisteredToolId}.privacy.body`
  // Questions and answers, which are both page content and FAQPage structured data
  // (FR-503).
  | `tool.${RegisteredToolId}.faq.heading`
  | `tool.${RegisteredToolId}.faq.1.question`
  | `tool.${RegisteredToolId}.faq.1.answer`
  | `tool.${RegisteredToolId}.faq.2.question`
  | `tool.${RegisteredToolId}.faq.2.answer`
  | `tool.${RegisteredToolId}.faq.3.question`
  | `tool.${RegisteredToolId}.faq.3.answer`;

/**
 * The interface itself: intake, progress, results and the controls between them.
 *
 * Shared across tools rather than keyed per tool, because the words do not change with
 * the operation — a file that is too large is too large on every route, and thirty
 * copies of "Download" is thirty chances for one of them to go untranslated (UI-11).
 */
export type UiStringId =
  // Intake (UI-02): drag-and-drop, the picker, and paste from the clipboard.
  | 'intake.heading'
  | 'intake.drop-prompt'
  | 'intake.browse'
  | 'intake.paste-hint'
  | 'intake.accepted-formats'
  // UI-09: a persistent indicator that the file is not uploaded. Persistent means it is
  // in the pre-rendered document, not drawn once processing starts.
  | 'intake.no-upload-notice'
  // DC-01: the route is a complete document before any script runs, so a visitor with
  // JavaScript off reads the whole page. What they cannot do is use the tool, and saying
  // why turns the limitation into the differentiator rather than a dead end.
  | 'intake.no-script'
  // The selected files, and reordering them (FR-101).
  | 'selection.heading'
  | 'selection.count.one'
  | 'selection.count.other'
  | 'selection.reorder-hint'
  | 'selection.needs-more'
  | 'selection.move-up'
  | 'selection.move-down'
  | 'selection.remove'
  | 'selection.clear'
  | 'selection.position'
  // Rejections at intake, which are taxonomy errors rendered the same way as any other
  // failure. These are the labels around them, not the messages themselves.
  | 'rejection.heading'
  | 'rejection.dismiss'
  // Running (UI-04).
  | 'action.cancel'
  | 'progress.stage.load'
  | 'progress.stage.process'
  | 'progress.stage.assemble'
  | 'progress.count'
  | 'progress.working'
  | 'progress.cancelled'
  // Results (UI-05, FR-504).
  | 'result.heading'
  | 'result.summary'
  | 'result.download'
  | 'result.download-all'
  | 'result.start-over';

/**
 * Split PDF's own interface vocabulary — FR-102, UI-11.
 *
 * A second group rather than additions to `UiStringId`, and the reason is that the shared
 * group turned out not to be shared. `selection.heading` is "Files to merge" and
 * `result.summary` is "Merged {count} files into one document" — both written when there
 * was one tool, both merge's words sitting in the group whose comment says the words do
 * not change with the operation. They do. Split takes one file and produces many, which is
 * the opposite sentence in both places.
 *
 * Widening the merge keys to cover both would reword merge's interface, and this change is
 * not allowed to touch merge. So split states its own, the duplication is visible rather
 * than hidden behind a key that means two things, and the duplication report says what the
 * shape should be: either per-tool keys derived from `RegisteredToolId`, as
 * `ToolContentStringId` already does, or genuinely neutral shared text. Not a third copy
 * of a word.
 */
export type SplitUiStringId =
  // The chosen document. One file, so no ordering and no drag: the merge vocabulary of
  // positions and moves has nothing to say here, and there is no count to render — the page
  // count is only known inside the worker, after the document is parsed.
  | 'split.file.heading'
  // How to divide it — the three modes FR-102 names.
  | 'split.mode.heading'
  | 'split.mode.ranges'
  | 'split.mode.ranges.hint'
  | 'split.mode.interval'
  | 'split.mode.interval.hint'
  | 'split.mode.bookmarks'
  | 'split.mode.bookmarks.hint'
  // The inputs each mode needs. A range list is typed, an interval is a number, and
  // bookmarks need nothing.
  | 'split.ranges.label'
  | 'split.ranges.example'
  | 'split.interval.label'
  // How the results come back (UI-05): separate downloads, or one archive.
  | 'split.delivery.heading'
  | 'split.delivery.files'
  | 'split.delivery.archive'
  // Results. Counted, because the count is the thing a split user checks.
  | 'split.result.heading'
  | 'split.result.summary.one'
  | 'split.result.summary.other'
  | 'split.result.summary.archive'
  | 'split.result.download'
  | 'split.result.download-all'
  | 'split.result.start-over';

export type StringId =
  | ErrorStringId
  | LabelStringId
  | UnitStringId
  | ListStringId
  | ToolContentStringId
  | UiStringId
  | SplitUiStringId;

/**
 * A complete set of strings for one language.
 *
 * `Record<StringId, string>` is what makes a translation complete by construction: a
 * catalogue missing a key does not compile. Adding Urdu means adding a file that satisfies
 * this type — no code change anywhere else, which is what UI-11 asks for.
 */
export type StringCatalogue = Readonly<Record<StringId, string>>;

/**
 * Values substituted into a template.
 *
 * Every value here is derived from a `ToolError`'s detail, which `forbidden.ts` has
 * already proven free of file content, file names and document metadata — so although
 * this type permits a bare `string`, nothing unsafe can reach it. The renderer is the
 * only producer; callers do not supply parameters.
 */
export type StringParams = Readonly<Record<string, string | number>>;
