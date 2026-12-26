/**
 * Stop a third-party parser writing the user's document to the console — INV-6, FR-720.
 *
 * ## The measured problem
 *
 * pdf-lib writes to the console from inside its parser, and not only structural notes. In
 * `BaseParser`:
 *
 *     var msg = "Parsed number that is too large for some PDF readers: " + value + ...
 *     console.warn(msg);
 *
 * `value` is a number read out of the user's file. `PDFParser` logs object positions and
 * references; `FlateStream` logs a code from inside a compressed stream. That is document
 * content and document structure going to a log, and INV-6 is explicit that no file
 * content reaches logs, with FR-720 saying the same about error reports.
 *
 * A browser console is a log in the sense that matters. Error-reporting SDKs capture
 * console output as breadcrumbs by default and send it with the next report, so a console
 * line is one dependency away from being a network request carrying a fragment of
 * someone's document. The project has an error-reporting DSN in `.env.example` and will
 * one day install something behind it.
 *
 * ## Why silencing, and why only here
 *
 * The alternative is patching or forking pdf-lib, which is a maintenance burden taken on
 * for the lifetime of the dependency. Silencing is one call, at one place, and it costs
 * nothing: nothing in the worker has anything to say. `serveToolModule` does not log, and
 * the tool module cannot — a tool reports through `ctx.onProgress` and its return value.
 *
 * It is scoped to the worker, which is the only place a document is parsed. The main thread
 * keeps its console: silencing that would hide our own problems to solve a problem that
 * does not exist there.
 *
 * `console.error` is left alone. pdf-lib does not use it, and a genuine crash should still
 * be visible to whoever is looking.
 */

/** Methods a parser might write to. Everything but `error`. */
const SILENCED = ['log', 'info', 'debug', 'warn', 'trace'] as const;

const noop = (): void => {
  /* deliberately nothing: see above */
};

/**
 * Replace the console's reporting methods with no-ops.
 *
 * Takes the console to silence rather than reaching for the global, so that it can be
 * tested on an object instead of on the test runner's own output. Written through an index
 * rather than as `console.log = noop`, which keeps the lint rule that bans console calls
 * meaningful — the rule reads a member expression on `console`, and this file would
 * otherwise be asking for an exemption from a rule it agrees with.
 */
export function silenceThirdPartyLogging(target: object = globalThis.console): void {
  const methods = target as unknown as Record<string, unknown>;
  for (const method of SILENCED) {
    methods[method] = noop;
  }
}
