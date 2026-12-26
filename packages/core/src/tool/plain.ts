/**
 * What may be a tool's options — the second half of INV-1.
 *
 * A tool is `(buffers, options) => buffers`. Options therefore have to be plain data:
 * numbers, booleans, strings, nulls, and arrays and objects of those. Nothing else.
 *
 * That is not tidiness. Three separate requirements collapse into this one constraint,
 * and each of them fails if options are allowed to be arbitrary objects.
 *
 *   - DC-06 and PR-12 put client-side processing in a Web Worker, so options cross a
 *     `postMessage` boundary and must survive the structured clone algorithm. A function
 *     or a DOM node throws `DataCloneError` at the boundary — at runtime, in front of a
 *     user, for the one tool nobody tested on a slow device.
 *   - FR-601 requires a server-side equivalent of every client tool, reachable
 *     programmatically. Options have to serialise to a request body, which rules out
 *     anything carrying behaviour or identity.
 *   - INV-1 says a tool does not render, does not fetch and does not know what a route
 *     is. Forbidding functions in options is what makes that mechanical: a tool cannot be
 *     handed a callback, so it cannot report progress except through `ctx.onProgress`,
 *     and cannot be handed a DOM node, because every DOM type carries methods.
 *
 * The mechanism is the one `errors/forbidden.ts` already uses for SEC-11: a conditional
 * type that inspects what was actually passed and resolves to `never` when it finds
 * something it will not accept. The difference between the two is worth stating, because
 * they look alike and forbid opposite things. An error detail may not contain a wide
 * `string`, since that is where a file name hides. A tool's options *must* be able to
 * contain one: a password (FR-117) and watermark text (FR-116) are strings, and they are
 * the user's own input rather than something read out of their document.
 */

/**
 * Anything callable, matched structurally. `never[]` in the parameter position is what
 * makes this match every function arity rather than only nullary ones.
 */
type AnyFunction = (...args: never[]) => unknown;

/**
 * Does `T` contain something that is not plain data, at any depth?
 *
 * DOM types need no special case. `Document`, `Window` and `HTMLElement` all carry
 * methods, so the recursion below finds a function among their properties and rejects
 * them without this file ever naming a DOM type — which it could not do anyway, since
 * `packages/core` compiles without the DOM library so that it can run on both tiers.
 *
 * A self-referential type — a DOM node, whose `ownerDocument` leads back to itself — can
 * exhaust the instantiation depth limit instead of resolving to `true`. That is still a
 * rejection: it is a compile error at the call site, which is the outcome either way.
 */
export type ContainsNonPlain<T> = [T] extends [never]
  ? false
  : // `any` satisfies every check below it, so it is rejected outright. Lint bans `any`
    // in our own code, but a dependency's types can still produce one.
    0 extends 1 & T
    ? true
    : // `unknown` accepts a function, so a field typed `unknown` is a hole.
      [unknown] extends [T]
      ? true
      : T extends AnyFunction
        ? true
        : T extends symbol
          ? true
          : // Structured clone carries these, but they do not survive a JSON request body
            // (FR-601) and they are not expressible in a query string, so they are not
            // options. A tool that wants a moment in time takes a number of milliseconds.
            T extends Date | RegExp | Map<unknown, unknown> | Set<unknown>
            ? true
            : T extends string | number | boolean | bigint | null | undefined
              ? false
              : T extends readonly (infer Element)[]
                ? ContainsNonPlain<Element>
                : T extends object
                  ? true extends { [K in keyof T]-?: ContainsNonPlain<T[K]> }[keyof T]
                    ? true
                    : false
                  : false;

/**
 * `unknown` when `T` is plain data, `never` when it is not.
 *
 * Resolving to `unknown` rather than to `T` is what lets this sit in an intersection
 * beside the type being guarded — `ToolModule<TOptions> & PlainOptions<TOptions>` — 
 * without demanding that the module object also have the options' own properties.
 * `X & unknown` is `X`; `X & never` is `never`, and nothing is assignable to `never`, so
 * the call site fails to compile.
 */
export type PlainOptions<T> = ContainsNonPlain<T> extends true ? never : unknown;

/** A tool that takes no options. */
export type NoOptions = Readonly<Record<string, never>>;
