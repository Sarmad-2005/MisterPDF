/**
 * INV-1 at the type level: a tool is `(buffers, options) => buffers` and nothing else.
 *
 * Most of this file is checked by `make typecheck` rather than by `make test`. Each
 * `@ts-expect-error` marks a tool that must not be expressible, and an unused
 * `@ts-expect-error` is itself a compile error — so if the guard in `plain.ts` stops
 * working, this file stops compiling. That is the acceptance criterion, stated as
 * something CI can fail on: an attempt to write a tool that touches the DOM does not get
 * a review comment, it gets a build failure.
 *
 * The runtime half is small on purpose. There is little behaviour here to test; the
 * contract is a shape, and a shape is checked by the compiler.
 */

import { describe, expect, it } from 'vitest';

import { defineTool } from './contract.js';
import type { ToolContext, ToolInput, ToolModule, ToolOutput, ToolProgress } from './contract.js';
import type { ContainsNonPlain } from './plain.js';
import { fakeToolInput, fakeToolOutput } from './fixtures.js';

// ---------------------------------------------------------------------------------
// The guard recognises what it is for.
// ---------------------------------------------------------------------------------

/** Fails to compile unless `T` is exactly `true`. */
type Expect<T extends true> = T;

/**
 * Structural stand-ins for the DOM.
 *
 * `packages/core` compiles with `lib: ES2022` and no DOM library, so `Document` and
 * `HTMLElement` are not names this file can write — which is itself part of the
 * guarantee, and is asserted further down. These shapes are what those types *are* to the
 * guard: objects carrying methods. Matching structurally is the same choice `forbidden.ts`
 * makes for `Blob` and `File`, and for the same reason: it catches the type nobody has
 * thought of yet without this package taking a dependency on a platform library.
 */
interface DocumentLike {
  readonly createElement: (tag: string) => { readonly append: (child: unknown) => void };
}
interface WindowLike {
  readonly location: { readonly assign: (url: string) => void };
}

type _DocumentIsNotPlain = Expect<ContainsNonPlain<DocumentLike>>;
type _WindowIsNotPlain = Expect<ContainsNonPlain<WindowLike>>;
type _CallbackIsNotPlain = Expect<ContainsNonPlain<{ readonly onTick: () => void }>>;
type _NestedCallbackIsNotPlain = Expect<ContainsNonPlain<{ readonly deep: { readonly fn: () => void } }>>;
type _CallbackInArrayIsNotPlain = Expect<ContainsNonPlain<readonly (() => void)[]>>;
// `unknown` accepts every one of the above, so a field typed `unknown` is a hole in the
// guard rather than a gap in it.
type _UnknownIsNotPlain = Expect<ContainsNonPlain<{ readonly whatever: unknown }>>;
type _SymbolIsNotPlain = Expect<ContainsNonPlain<{ readonly key: symbol }>>;
type _DateIsNotPlain = Expect<ContainsNonPlain<{ readonly at: Date }>>;

/**
 * And accepts what tools legitimately need. A password (FR-117) and watermark text
 * (FR-116) are wide strings, which the *error* guard forbids and this one must not: there
 * the string is a place a file name hides, here it is the user's own typing.
 */
type _PlainOptionsAreAccepted = Expect<
  ContainsNonPlain<{
    readonly password: string;
    readonly rotation: 90 | 180 | 270;
    readonly pages: readonly number[];
    readonly flatten: boolean;
    readonly margin: { readonly top: number; readonly left: number };
    readonly owner: string | null;
  }> extends false
    ? true
    : false
>;
type _NoOptionsIsAccepted = Expect<ContainsNonPlain<Record<string, never>> extends false ? true : false>;

// ---------------------------------------------------------------------------------
// A tool that touches the DOM does not compile.
// ---------------------------------------------------------------------------------

const emptyRun = async (): Promise<ToolOutput> => fakeToolOutput();

// @ts-expect-error INV-1: a tool may not be handed a DOM object. `DocumentLike` carries
// methods, so `PlainOptions` resolves to `never` and the whole argument is unassignable.
const _domTool = defineTool<{ readonly document: DocumentLike }>({
  id: 'dom-tool',
  run: emptyRun,
});

// @ts-expect-error INV-1: nor a window.
const _windowTool = defineTool<{ readonly window: WindowLike }>({
  id: 'window-tool',
  run: emptyRun,
});

// @ts-expect-error INV-1: progress is reported through `ctx.onProgress` and nowhere else,
// so a tool cannot be given a callback to report it through instead.
const _callbackTool = defineTool<{ readonly onProgress: (done: number) => void }>({
  id: 'callback-tool',
  run: emptyRun,
});

// @ts-expect-error INV-1: a callback does not become acceptable by being nested.
const _nestedCallbackTool = defineTool<{ readonly hooks: { readonly done: () => void } }>({
  id: 'nested-callback-tool',
  run: emptyRun,
});

// @ts-expect-error INV-1: `unknown` would accept any of the above, so it is a hole.
const _unknownTool = defineTool<{ readonly payload: unknown }>({
  id: 'unknown-tool',
  run: emptyRun,
});

/**
 * The global is not reachable either, which is the half the options guard cannot cover: a
 * tool that never names a DOM type in its signature can still reach for one in its body.
 * Two things stop that. The project's `lib` is `ES2022`, so `document` is not a declared
 * name anywhere in the tree — which is what the assertion below proves. And a
 * `no-restricted-globals` rule covers `packages/tools-client` specifically, so the day
 * `apps/web` needs the DOM library, tools do not inherit it.
 */
async function _bodyTouchingDom(): Promise<ToolOutput> {
  // @ts-expect-error INV-1: `document` is not a name a tool can reach.
  document.createElement('a');
  return fakeToolOutput();
}

// A legitimate tool, for contrast: plain options, buffers in, buffers out.
const rotateTool = defineTool<{ readonly rotation: 90 | 180 | 270; readonly pages: readonly number[] }>(
  {
    id: 'rotate-pdf',
    run: async (input: ToolInput, options, ctx: ToolContext): Promise<ToolOutput> => {
      ctx.onProgress({ determinacy: 'determinate', stage: 'process', completed: 0, total: 1 });
      return { documents: input.documents.map(() => fakeToolOutput().documents[0]!) };
    },
  },
);

describe('defineTool', () => {
  it('returns the module it was given, unchanged', () => {
    expect(rotateTool.id).toBe('rotate-pdf');
  });

  it('produces a module satisfying the contract', async () => {
    const reported: ToolProgress[] = [];
    const ctx: ToolContext = {
      onProgress: (progress) => reported.push(progress),
      signal: new AbortController().signal,
    };

    const output = await rotateTool.run(fakeToolInput(), { rotation: 90, pages: [1] }, ctx);

    expect(output.documents).toHaveLength(1);
    expect(reported).toEqual([
      { determinacy: 'determinate', stage: 'process', completed: 0, total: 1 },
    ]);
  });

  it('is assignable to the unparameterised module type', () => {
    const asModule: ToolModule<{ readonly rotation: 90 | 180 | 270; readonly pages: readonly number[] }> =
      rotateTool;
    expect(asModule.id).toBe('rotate-pdf');
  });
});
