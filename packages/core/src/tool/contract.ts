/**
 * The tool contract — INV-1, FR-100, MNT-01, MNT-02.
 *
 * A tool is a pure function over buffers:
 *
 *     (input, options, ctx) => Promise<output>
 *
 * It does not render, it does not fetch, it does not know what a route is, and it does
 * not touch a file. Everything it receives arrives in `input` and `options`; everything
 * it produces leaves in the returned `ToolOutput`; the only thing it may do besides
 * return is report progress through `ctx.onProgress` and watch `ctx.signal`.
 *
 * That shape is what makes a tool testable without a browser, and movable between the
 * three places the specification requires it to run — the Web Worker (DC-06), the
 * server-side equivalent (FR-601) and the programmatic interface (FR-601) — without
 * being rewritten for each. Forty-one tools are the reason: a contract that holds is
 * worth more here than at ten.
 *
 * What the types enforce, and what they do not:
 *
 *   - A tool cannot be handed a DOM object, a callback or any other non-plain value,
 *     because `PlainOptions` rejects them (see `plain.ts`). This is the type-level half
 *     of "no window, no document, no second progress channel".
 *   - A tool cannot reach a DOM global from its body by type alone. TypeScript cannot
 *     see that; a `no-restricted-globals` rule in `eslint.config.mjs` does, and the
 *     project's `lib` is `ES2022`, so `document` is not even a declared name.
 *   - A tool cannot be stopped from throwing something outside the taxonomy by types:
 *     TypeScript has no checked exceptions, and claiming otherwise would be a fiction.
 *     Two things cover it instead — a lint rule that permits only
 *     `throw new ToolErrorException(...)` inside `packages/tools-client`, and the worker
 *     bridge, which maps anything else to `Internal` so that no unclassified failure can
 *     reach a user. `bridge.test.ts` proves the second.
 */

import type { ToolError } from '../errors/create.js';
import type { FileContent, FileName } from '../errors/forbidden.js';
import type { FormatId, MemoryStage } from '../errors/kinds.js';
import type { NoOptions, PlainOptions } from './plain.js';

/**
 * A tool's identifier.
 *
 * A bare string for now. The registry in `packages/core` (INV-5) is what will narrow
 * this to a union of the tools that exist, at which point every route, navigation entry
 * and metadata record is generated from the same set. Tool modules are written against
 * this alias so that narrowing it later touches no tool.
 */
export type ToolId = string;

/** One document handed to a tool. */
export interface InputDocument {
  /**
   * The name the file arrived with, branded so that it cannot be passed where an
   * ordinary `string` is accepted — a log call, say, or an error detail (INV-6, SEC-11).
   * A tool needs it to derive a sensible output name and for nothing else.
   */
  readonly name: FileName;
  /** The bytes. Branded for the same reason, and the same way. */
  readonly bytes: FileContent;
  /**
   * The format, as established by content inspection rather than by the file extension
   * (FR-220). A tool trusts this and does not re-sniff.
   */
  readonly format: FormatId;
}

/**
 * What a tool is given.
 *
 * Always a list, including for the many tools that operate on exactly one document. A
 * single-document tool rejecting a second one is a `ToolError`, which is a thing the
 * caller can render (UI-10); a contract with two input shapes is a thing every caller
 * has to branch on forever.
 */
export interface ToolInput {
  readonly documents: readonly InputDocument[];
}

/** One document a tool produced. */
export interface OutputDocument {
  /**
   * What to call this file if the user saves it. A suggestion, not a path: a tool has no
   * filesystem, and result delivery (FR-504) decides what actually happens.
   */
  readonly suggestedName: FileName;
  readonly bytes: FileContent;
  readonly format: FormatId;
}

/** What a tool produced. */
export interface ToolOutput {
  readonly documents: readonly OutputDocument[];
}

/**
 * Where an operation has got to.
 *
 * Mirrors `MemoryStage`, deliberately and by alias rather than by copy: when a run fails
 * for want of memory, the stage the user is told about (REL-03) is the stage the last
 * progress report named, and the two cannot drift into disagreement if there is only one
 * of them.
 */
export type ToolStage = MemoryStage;

/**
 * A progress report — UI-04.
 *
 * Determinate where progress is measurable, indeterminate otherwise, which is what UI-04
 * requires, expressed so that the indeterminate case cannot carry a fraction and the
 * determinate case cannot omit one. A tool that is merging thirty files knows both
 * numbers; a tool waiting on a single opaque WASM call knows neither, and saying so is
 * more honest than a bar that sits at 50%.
 */
export type ToolProgress =
  | {
      readonly determinacy: 'determinate';
      readonly stage: ToolStage;
      /** Units finished. Pages, documents, bytes — whichever the tool counts in. */
      readonly completed: number;
      /** Units in total. Never zero: a determinate report of nothing is indeterminate. */
      readonly total: number;
    }
  | {
      readonly determinacy: 'indeterminate';
      readonly stage: ToolStage;
    };

/**
 * Everything a tool may reach besides its arguments.
 *
 * Two members, and there will not be a third without an amendment to this file. The
 * absence is the design: a tool with no logger cannot log a file name (INV-6), a tool
 * with no fetch cannot upload one (FR-100), and a tool with no clock cannot make its
 * tests flaky.
 *
 * `onProgress` is a function, which `plain.ts` forbids in options. That is consistent
 * rather than contradictory: options cross the worker boundary and must be cloneable,
 * whereas a context is built on whichever side the tool is running and never crosses
 * anything. The bridge constructs this inside the worker.
 */
export interface ToolContext {
  /** Report progress. Reports after the run has settled are ignored, not an error. */
  readonly onProgress: (progress: ToolProgress) => void;
  /**
   * Cancellation (UI-04's companion: an operation a user can start, they can stop).
   * A long-running tool checks `signal.aborted` between units of work and stops. One
   * that does not is terminated by the bridge, which is why a tool should do its own
   * checking: terminating a worker is a blunt instrument that loses the output.
   */
  readonly signal: AbortSignal;
}

/**
 * A tool.
 *
 * `run` is a property with a function type rather than a method, so that TypeScript
 * applies contravariant parameter checking to it. Method syntax is bivariant, which
 * would let an implementation widen `ToolInput` into something the contract does not
 * promise.
 */
export interface ToolModule<TOptions = NoOptions> {
  readonly id: ToolId;
  readonly run: (
    input: ToolInput,
    options: TOptions,
    ctx: ToolContext,
  ) => Promise<ToolOutput>;
}

/**
 * Declare a tool.
 *
 * The sanctioned constructor, in the same shape and for the same reason as
 * `createError`: the guard has to sit at a call site to do anything, because what it
 * checks is the type argument that was actually used.
 *
 * `TOptions` is inferred from the `ToolModule<TOptions>` member of the intersection;
 * `PlainOptions<TOptions>` then resolves to `unknown` and changes nothing, or to
 * `never`, which makes the whole parameter `never` and the call fail to compile. A tool
 * whose options contain a DOM node, a callback or any other non-plain value does not
 * ship — not because review caught it, but because it does not build.
 */
export function defineTool<TOptions = NoOptions>(
  module: ToolModule<TOptions> & PlainOptions<TOptions>,
): ToolModule<TOptions> {
  return module;
}

/**
 * The result of running a tool.
 *
 * Three outcomes, not two. Cancellation is not a failure — the user got what they asked
 * for — so it does not borrow an error kind, and a caller handling it does not have to
 * decide which kinds mean "stopped on purpose". The taxonomy has no `Cancelled` for the
 * same reason: there is nothing to tell the user about it (UI-10) and nothing to
 * prioritise in the failure taxonomy (FR-703).
 */
export type ToolRunOutcome =
  | { readonly status: 'completed'; readonly output: ToolOutput }
  | { readonly status: 'aborted' }
  | { readonly status: 'failed'; readonly error: ToolError };
