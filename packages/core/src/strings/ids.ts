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

export type StringId = ErrorStringId | LabelStringId | UnitStringId | ListStringId;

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
