/**
 * What every engine adapter has in common, whatever it does — DC-10, MNT-03, INV-2.
 *
 * Four capability interfaces sit beside this file, one per capability class, and none of
 * them names a binary, a vendor or a command-line flag. That is the substitutability
 * DC-10 asks for: the calling code — a server tool, eventually — holds a `PdfStructureTool`
 * and never learns which program is behind it, so replacing that program because its
 * licence position changed (CON-03, OI-01) touches one adapter and nothing that calls it.
 *
 * ## Outcomes, not exceptions
 *
 * An adapter never throws and never rejects. Every method resolves to an `EngineOutcome`,
 * for the same reasons the worker bridge resolves to a `ToolRunOutcome`:
 *
 *   - **Every failure is a kind from the taxonomy.** An engine fails in ways nobody
 *     enumerated — a missing shared library, a signal, a full disk — and an exception is
 *     where those escape untranslated. A promise that cannot reject has nowhere to carry a
 *     raw `stderr`, an `errno` message or a stack naming a path inside the job's working
 *     directory, which is a path a file name could be part of (SEC-11, FR-720).
 *   - **Cancellation is not a failure.** A job the user abandoned resolves `aborted`, and
 *     does not borrow an error kind for it. The taxonomy has no `Cancelled` for the same
 *     reason the bridge does not.
 */

import type { EngineCapability, ErrorKind, ToolError } from '@misterpdf/core';

/** What an engine call came to. Mirrors `ToolRunOutcome` in `packages/core`. */
export type EngineOutcome<T> =
  | { readonly status: 'completed'; readonly value: T }
  | { readonly status: 'aborted' }
  | { readonly status: 'failed'; readonly error: ToolError };

/**
 * How far a call that works page by page has got: `done` of `total` pages finished.
 * Counts and nothing else, so what it carries can be shown to a user or stored beside a job
 * without anything read out of the document travelling with it (SEC-11).
 */
export interface EngineProgress {
  readonly done: number;
  readonly total: number;
}

/**
 * What every call takes besides its request.
 *
 * Cancellation, and where to report progress. Deadlines are the adapter's, set when it is
 * constructed from configuration (INV-4), because a caller choosing its own deadline per call
 * is a caller able to choose none.
 */
export interface EngineCall {
  readonly signal: AbortSignal;
  /**
   * Told as each page is finished, by the adapters whose work is page by page and slow
   * enough for it to matter (FR-208's recognition). Optional on both sides: an adapter that
   * cannot tell reports nothing, and a caller that does not ask is told nothing. Never called
   * after the call has resolved.
   */
  readonly onProgress?: (progress: EngineProgress) => void;
}

/**
 * Whether an adapter can serve its capability on this host.
 *
 * `missing`: the program is not where the adapter was told to find it, or cannot be run.
 * `unsupported-version`: it runs, and its version is outside the range the adapter was
 * written against — which matters because these adapters classify failures by reading
 * what the program reports, and that wording is not an interface anybody promised to keep.
 * `cannot-start`: it reports a supported version but will not run as the adapter runs it —
 * a browser whose sandbox the host does not permit, most commonly.
 */
export type EngineAvailability =
  | { readonly available: true; readonly version: string }
  | { readonly available: false; readonly reason: 'missing' | 'unsupported-version' | 'cannot-start' };

/**
 * A version range, as the inclusive lower bound and the exclusive upper bound on the major
 * version. Deliberately not a semver string: these programs do not use semver, and a
 * parser for one is more surface than the two comparisons the adapters actually make.
 */
export interface VersionRange {
  readonly minimum: readonly [major: number, minor: number];
  readonly belowMajor: number;
}

/**
 * The licence classes an engine may carry under CON-03, LIC-02 and LIC-03.
 *
 * A closed union rather than a free-form SPDX string, so that an adapter declaring an
 * AGPL engine is a compile error rather than a review comment. MPL-2.0 is file-level copyleft
 * and is not network copyleft; it is here because LibreOffice is under it, and because a
 * program reached by spawning it is an aggregate rather than a derivative either way. The
 * `scripts/check-licences.mjs` gate covers what is installed through npm; nothing an adapter
 * spawns is, so this type and `ENGINE_REGISTER` are where that half of LIC-01 lives.
 */
export type PermittedEngineLicence = 'Apache-2.0' | 'MIT' | 'BSD-3-Clause' | 'MPL-2.0';

/**
 * One way an engine is known to fail, and the taxonomy kind the adapter turns it into.
 *
 * `symptom` is a kebab-case slug rather than a sentence: the sentence belongs in the doc
 * comment on the adapter, where an operator reads it, and prose in a string literal is what
 * the UI-11 lint rule exists to stop. What the slug buys is that the mapping is data — a
 * test can see that every adapter says what a timeout and an unexplained exit become.
 */
export interface FailureMode {
  readonly symptom: string;
  readonly becomes: ErrorKind;
}

/**
 * Everything an operator needs to know to install, upgrade or replace one adapter's engine.
 *
 * Written in code rather than in a README because it is checked: every real adapter
 * exports one, `ENGINE_REGISTER` lists them, and the register test fails on an adapter with
 * a licence outside `PermittedEngineLicence`, no version range, or a failure list that does
 * not say what a timeout and an unexplained exit become. A description that can drift from
 * the code it describes is one that will. Where the program comes from, and the reasoning
 * behind each failure mode, is in the doc comment on the adapter beside it.
 */
export interface EngineDescription {
  readonly capability: EngineCapability;
  /** The program the adapter runs, by its usual name. Its path comes from configuration. */
  readonly binary: string;
  readonly versions: VersionRange;
  readonly licence: PermittedEngineLicence;
  readonly failureModes: readonly FailureMode[];
}

/** What every adapter, real or fake, offers besides its capability. */
export interface Engine {
  readonly capability: EngineCapability;
  /**
   * Whether the adapter can serve requests on this host. Resolves; never rejects. A
   * server checks this at startup so a missing engine is an operations alert rather than
   * the first user's failed job.
   */
  availability(call: EngineCall): Promise<EngineAvailability>;
}
