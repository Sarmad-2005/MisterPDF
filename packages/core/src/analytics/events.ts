/**
 * The analytics hook — FR-700, FR-703, FR-720, FR-721, INV-6.
 *
 * What a tool run reports about itself, and the one seam P20 connects a collector to. The
 * classification half of this already existed — `toAnalyticsClass` and `toAnalyticsEvent`
 * in `errors/`, which say what *sort* of thing a failure was (FR-703) — and had no
 * counterpart for a run that succeeded, and nowhere to send either. This is that
 * counterpart and that seam.
 *
 * It is deliberately the whole of the hook. There is no transport, no queue, no consent
 * gate and no identifier: FR-722 to FR-724 are a collector's problem, and a collector that
 * does not exist yet should not have its decisions made for it here. What this fixes is the
 * shape of the event, which is the part that is hard to change later because every tool
 * will have been emitting it.
 *
 * ## FR-720 and INV-6, as a type rather than a promise
 *
 * Analytics shall not record file names, file content, document metadata or any text
 * extracted from a document. `ToolRunEvent` is built from numbers and enumerated string
 * literals for the same reason `ErrorDetail` is — there is nowhere for a file name to sit —
 * and `events.test.ts` runs the event type through `ContainsForbidden`, which is the same
 * check `createError` applies to an error detail. A field typed `string` added to this
 * interface stops the build.
 *
 * Note what is *not* excluded: counts and durations. How many documents a run took and how
 * long it ran are facts about the operation, not about the document — FR-712 needs them to
 * compare revenue against cost per operation, and no part of a user's file can be
 * reconstructed from "four documents in 1,800ms".
 *
 * ## FR-721: collection shall not block or delay any processing operation
 *
 * `report` wraps the sink so that a collector which throws, or has not been configured,
 * cannot fail a run that worked. That is a requirement rather than defensiveness: the user
 * merged their files, and a measurement problem is ours.
 *
 * Nothing here is asynchronous for the same reason. A sink that wants to batch or defer
 * does it on its own side; a hook that returned a promise would be a hook callers could
 * await, and the first one that did would put a network round trip in front of a result.
 */

import type { ToolError } from '../errors/create.js';
import { ERROR_TAXONOMY, type AnalyticsFailureClass, type ApiErrorCode } from '../errors/taxonomy.js';
import type { RegisteredToolId } from '../registry/ids.js';

/**
 * How a run ended.
 *
 * The three outcomes of `ToolRunOutcome`, by alias rather than by copy, so the two cannot
 * drift. Cancellation is one of them and is not a failure: a run the user stopped is a run
 * that did what it was told, and counting it as a failure would put it in the taxonomy that
 * drives prioritisation (FR-703) alongside the documents that actually could not be read.
 * It is worth counting separately, though — a tool people habitually cancel is a tool that
 * is too slow or is doing the wrong thing.
 */
export type ToolRunOutcomeKind = 'completed' | 'aborted' | 'failed';

/**
 * What one tool run reports.
 *
 * Every field is a number or an enumerated literal. See the heading for why, and
 * `events.test.ts` for the check that keeps it that way.
 */
export interface ToolRunEvent {
  /**
   * Which tool — `RegisteredToolId`, not the open `ToolId` a tool module declares.
   *
   * The narrower of the two on purpose, and the type checker insisted. `ToolId` is a bare
   * `string`, so a field holding one is a field a file name fits in, and
   * `ContainsForbidden` resolves to `true` for the whole event — which is the FR-720 guard
   * working rather than an inconvenience. It is also the right set: this counts the tools
   * the product ships, and a throwaway module declared in a test has nothing to report.
   */
  readonly tool: RegisteredToolId;
  readonly outcome: ToolRunOutcomeKind;
  /** Documents in. Not their names, their sizes or anything about them. */
  readonly inputCount: number;
  /** Documents out. Zero for a run that did not finish. */
  readonly outputCount: number;
  /**
   * Wall-clock milliseconds from the start of the run to its outcome, reading included.
   *
   * The figure PR-06 is written against, measured where the user experiences it rather than
   * where it is convenient to measure — which is why it starts before the files are read
   * and not when the worker replies.
   */
  readonly durationMs: number;
  /**
   * The failure taxonomy class, for a run that failed — FR-703.
   *
   * "What sort of thing went wrong", which is the question analytics answers; the kind
   * itself is more detail than prioritisation needs. Absent on any other outcome.
   */
  readonly failureClass?: AnalyticsFailureClass;
  /**
   * The stable API code of the failure, for a run that failed.
   *
   * Carried alongside the class because the class deliberately groups kinds — `user_input`
   * covers an invalid range, an unsupported format and an oversized file — and the code is
   * what distinguishes them when a spike in one class needs explaining. Stable by CI-06, so
   * a series built on it survives.
   */
  readonly failureCode?: ApiErrorCode;
}

/**
 * Where events go.
 *
 * A function, not an interface with methods, because there is one thing to report and a
 * second method would be a second thing for a tool to think about. P20 supplies one; until
 * then every caller gets `noAnalytics` and nothing is collected, which is the right default
 * for a product whose claim is that nothing leaves the device.
 */
export type ToolAnalytics = (event: ToolRunEvent) => void;

/**
 * The default sink: nothing is collected.
 *
 * Not `undefined`, so that a caller has one shape to hold and no branch to write. A hook
 * that is optional at every call site is a hook that is forgotten at one of them.
 */
export const noAnalytics: ToolAnalytics = () => {
  // Deliberately empty. See above.
};

/**
 * The analytics fields describing a failure.
 *
 * Split out because the mapping from a `ToolError` to what analytics records is the
 * taxonomy's business and not the caller's, and because a caller assembling these by hand
 * is a caller that can put the kind in where the class belongs.
 */
export function failureFieldsOf(
  error: ToolError,
): Pick<ToolRunEvent, 'failureClass' | 'failureCode'> {
  const entry = ERROR_TAXONOMY[error.kind];
  return { failureClass: entry.analytics, failureCode: entry.code };
}

/**
 * Report an event, and never let reporting break the thing it is reporting on — FR-721.
 *
 * The one call site a tool runner needs. A sink that throws is swallowed: a user whose
 * merge succeeded does not get an error because a measurement did not.
 */
export function report(analytics: ToolAnalytics, event: ToolRunEvent): void {
  try {
    analytics(event);
  } catch {
    // FR-721. Nothing is logged about it either: a log line here would be written on the
    // failure path of the thing that watches failure paths, and the only information it
    // could carry is the sink's own message.
  }
}
