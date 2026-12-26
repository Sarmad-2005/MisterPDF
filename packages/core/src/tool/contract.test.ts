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

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
 * Structural rather than real, so that the guard is tested on what those types *are* to it
 * — objects carrying methods — without this package naming a platform type. The same choice
 * `forbidden.ts` makes for `Blob` and `File`, and for the same reason: it catches the type
 * nobody has thought of yet.
 *
 * These were once the only way to write the test, because `lib` was `ES2022` and `Document`
 * was not a name that existed anywhere in the tree. That is no longer true — `apps/web` and
 * `packages/ui` need the DOM library and `lib` is one setting for the whole project — so the
 * body half of INV-1 now rests entirely on the `no-restricted-globals` rule. See
 * `the body half of INV-1` below, which is where that is asserted.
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

/**
 * The body half of INV-1.
 *
 * The options guard above stops a tool being *handed* a DOM object. It cannot stop a tool
 * reaching for a global in its body, and no type can: the compiler sees a name, not where
 * it came from.
 *
 * This used to be covered by the compiler anyway, by accident of configuration — `lib` was
 * `ES2022`, so `document` was not a declared name anywhere in the tree and a tool that
 * wrote it did not build. That stopped being true when `apps/web` and `packages/ui` needed
 * the DOM library, because `lib` is one setting for the whole project. The lint rule
 * scoped to `packages/tools-client` is now the only thing holding this up, which the rule's
 * own comment predicted it would be.
 *
 * So the assertion follows the guarantee rather than staying where it was comfortable. It
 * reads the lint configuration, because that is the artefact that now carries the weight,
 * and because a rule that is quietly narrowed is indistinguishable from one that was never
 * there. It is a text scan over a config file, which is crude — the alternative was leaving
 * an invariant covered by nothing at all.
 */
describe('INV-1 in the body', () => {
  const config = readFileSync(join(process.cwd(), 'eslint.config.mjs'), 'utf8');

  it('scopes a no-restricted-globals rule to packages/tools-client', () => {
    expect(config).toContain("files: ['packages/tools-client/**");
    expect(config).toContain('no-restricted-globals');
    expect(config).toContain('TOOL_FORBIDDEN_GLOBALS');
  });

  it.each([
    ['document', 'rendering'],
    ['window', 'rendering'],
    ['fetch', 'the network, and FR-100'],
    ['XMLHttpRequest', 'the network'],
    ['localStorage', 'storage, and CON-08'],
    ['indexedDB', 'storage'],
    ['self', 'a second channel past the bridge'],
    ['postMessage', 'a second channel past the bridge'],
    ['Worker', 'a second channel past the bridge'],
  ])('forbids %s, which would reach %s', (name) => {
    expect(config).toContain(`'${name}',`);
  });
});
