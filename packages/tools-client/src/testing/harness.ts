/**
 * Running a tool from a test — D-12.
 *
 * Four functions, identical in both existing suites, and the kind of duplication that is
 * cheap to leave and expensive to have left: a harness copied into thirty-nine more suites
 * is thirty-nine places where the convention quietly diverges, and the convention here has
 * a lint rule behind it.
 *
 * Test-only. Nothing outside a `*.test.ts` imports this.
 */

import {
  asFileContent,
  asFileName,
  ToolErrorException,
  type FormatId,
  type InputDocument,
  type ToolContext,
  type ToolError,
  type ToolInput,
  type ToolModule,
  type ToolProgress,
} from '@misterpdf/core';

/** One input document, branded, with the defaults a test rarely cares about. */
export function document_(
  bytes: Uint8Array,
  name = 'input.pdf',
  format: FormatId = 'pdf',
): InputDocument {
  return { name: asFileName(name), bytes: asFileContent(bytes), format };
}

/** The input a tool is given. */
export function inputOf(documents: readonly InputDocument[]): ToolInput {
  return { documents };
}

/** A context that records what the tool reported, which is half of what UI-04 asks for. */
export function recordingContext(signal?: AbortSignal): {
  readonly ctx: ToolContext;
  readonly progress: ToolProgress[];
} {
  const progress: ToolProgress[] = [];
  return {
    progress,
    ctx: {
      onProgress: (report) => progress.push(report),
      signal: signal ?? new AbortController().signal,
    },
  };
}

/**
 * Run a tool and return the `ToolError` it refused with.
 *
 * **Nothing is rethrown, and that is the part worth copying forward.** A bare `throw`
 * inside `packages/tools-client` is a lint error — every failure resolves to a kind from
 * the taxonomy — and the rule covers test files too, which is right: a test that rethrows
 * an unclassified error reports it as a crash rather than as the finding it is. What comes
 * back for anything that is not a `ToolErrorException` is `undefined`, so the caller
 * asserts on it and the test says what was actually wrong.
 *
 * Generic over the options, because a tool with no options and a tool with three shapes of
 * them are both run from here.
 */
export async function refusalOf<TOptions>(
  tool: ToolModule<TOptions>,
  input: ToolInput,
  options: TOptions,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext(signal);
  const thrown: unknown = await tool.run(input, options, ctx).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}
