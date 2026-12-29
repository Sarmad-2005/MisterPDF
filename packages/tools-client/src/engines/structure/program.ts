/**
 * Reaching qpdf — FR-116, FR-117, FR-501, INV-1, INV-6.
 *
 * `capability.ts` calls `invokeQpdf` with a list of arguments and a buffer, and gets back an
 * exit status, the output bytes if there are any, and whatever qpdf said. The tools call
 * `capability.ts` and see none of this: they name a capability, not the engine (INV-2).
 *
 * ## Why the engine arrives through a dynamic import
 *
 * The same reason `../../raster/render.ts` loads pdf.js that way: the specifier decides which chunk
 * the engine lands in. qpdf is 355KB over the wire after brotli against pdf-lib's 166KB for
 * all of it (`docs/OI-03-findings.md`), and a static import would put it in whatever chunk
 * reaches this file — which, since `@misterpdf/tools-client` re-exports these tools, is every
 * tool's worker. Merge would pay 355KB to merge two documents it opens with pdf-lib, and
 * FR-501 would fail silently, because the route would still work. See `engine.ts` for why the
 * boundary is one module rather than two imports.
 *
 * ## Why a fresh module per invocation
 *
 * qpdf's `main` is a C++ program with static state and Emscripten does not reset it between
 * calls to `callMain`. Measured on this build: `--is-encrypted` over an encrypted document
 * answers the correct 0 on a fresh instance and 2 on a reused one — and the second answer
 * reads as "not encrypted", which is a wrong answer rather than a failure. So the module is
 * built per invocation and `QpdfInvoke` is single-shot by construction. The cost is an
 * instantiation per run, against a document operation already measured in seconds, and each
 * of these tools makes one invocation.
 *
 * ## Why the file names are constants
 *
 * MEMFS needs a name, and qpdf puts that name into its diagnostics. `in.pdf` and `out.pdf`
 * are ours and fixed: the document's real name never crosses this boundary, so no qpdf
 * message can contain it (INV-6, SEC-11). `protect-pdf.test.ts` asserts that with a file name
 * that would be unmistakable in any output.
 */

import {
  createError,
  ToolErrorException,
  type ToolContext,
} from '@misterpdf/core';

import type { QpdfModuleOptions } from '@jspawn/qpdf-wasm';

/** The input document, inside MEMFS. Never the user's own name — see the heading. */
export const QPDF_INPUT = 'in.pdf'; // config-exempt: an in-memory file name, not a path

/** Where qpdf is told to write. Read back, then discarded with the module. */
export const QPDF_OUTPUT = 'out.pdf'; // config-exempt: an in-memory file name, not a path

/** qpdf's exit status for a clean run. 3 means warnings only; 2 means it failed. */
export const QPDF_OK = 0; // config-exempt: qpdf exit status, qpdf manual §3.1
export const QPDF_WARNINGS = 3; // config-exempt: qpdf exit status, qpdf manual §3.1

/** What one qpdf invocation produced. */
export interface QpdfOutcome {
  /** qpdf's exit status: 0 success, 3 warnings only, 2 error. */
  readonly status: number;
  /** The output document, or `undefined` where qpdf wrote none. */
  readonly output: Uint8Array | undefined;
  /**
   * The lines qpdf wrote to its standard streams.
   *
   * **This never leaves the classifier.** qpdf interpolates object numbers and byte offsets
   * read out of the document into its messages — `expected endstream` arrives as
   * `in.pdf (xref stream: object 8 0, offset 806): expected endstream` — so the text is read
   * to choose a kind and is never carried in one. An error's detail is numbers, booleans and
   * enumerated literals, and `Safe<D>` makes anything else a compile error rather than a
   * review note (SEC-11, FR-720). The discipline `pdf-lib/errors.ts` already documents.
   */
  readonly diagnostics: readonly string[];
}

/** One qpdf invocation. Single-shot: see the heading. */
export type QpdfInvoke = (args: readonly string[], input: Uint8Array) => Promise<QpdfOutcome>;

/**
 * How qpdf is obtained.
 *
 * A seam, for the reason `DocumentOpener` is one in `raster/`: the suites drive the real
 * engine, and under Node the glue reaches `fetch` with a filesystem path and throws
 * `ERR_INVALID_URL`. The test loader hands the same qpdf its bytes through `instantiateWasm`
 * (`../../testing/engines/structure.ts`), so what the suites exercise is the engine itself rather than a
 * stand-in for it. The only thing replaced is how 1.27MB of WebAssembly arrives.
 */
export type QpdfLoader = () => Promise<QpdfInvoke>;

/** Assemble lines from one of Emscripten's character-at-a-time standard streams. */
export function lineSink(into: string[]): (code: number | null) => void {
  let pending = '';
  return (code) => {
    if (code === null || code === 10) {
      if (pending.length > 0) into.push(pending);
      pending = '';
      return;
    }
    pending += String.fromCharCode(code);
  };
}

/**
 * Drive one qpdf module over one document.
 *
 * Shared with the test loader, which differs from the browser's only in how the module is
 * created — so the writing, the call and the reading back are written once and both paths
 * exercise the same code.
 */
export async function invokeModule(
  create: (options: QpdfModuleOptions) => Promise<{
    readonly FS: { writeFile(path: string, data: Uint8Array): void; readFile(path: string): Uint8Array };
    callMain(args: readonly string[]): number;
  }>,
  extra: Pick<QpdfModuleOptions, 'locateFile' | 'instantiateWasm'>,
  args: readonly string[],
  input: Uint8Array,
): Promise<QpdfOutcome> {
  const diagnostics: string[] = [];
  const sink = lineSink(diagnostics);

  const options: QpdfModuleOptions = { noInitialRun: true, ...extra };
  // `FS.init` has to run inside `preRun`: after the runtime has started the standard streams
  // already exist and it throws `ENOTDIR`. The closure reads `options.FS`, which the glue has
  // attached by the time a `preRun` hook runs — the options object and the module object are
  // the same object.
  options.preRun = [
    () => {
      options.FS?.init(null, sink, sink);
    },
  ];

  const engine = await create(options);
  engine.FS.writeFile(QPDF_INPUT, input);
  const status = engine.callMain(args);

  let output: Uint8Array | undefined;
  try {
    output = engine.FS.readFile(QPDF_OUTPUT);
  } catch {
    // No output file, which is ordinary: qpdf writes nothing when it refuses. The status and
    // the diagnostics are what say why, and the caller classifies from those.
    output = undefined;
  }

  return { status, output, diagnostics };
}

/**
 * Load qpdf as the browser gets it.
 *
 * `locateFile` is what makes the engine findable after bundling. Emscripten's glue works out
 * where its `.wasm` lives from `document.currentScript` or `__filename`, and a module worker
 * has neither — so without this it asks for `qpdf.wasm` relative to the document's base URL
 * and gets the site's 404 page. The URL comes from the bundler's own asset emission, which is
 * the only answer that survives a build and the only one that is not a path written by hand
 * (INV-4).
 */
export const loadQpdf: QpdfLoader = async () => {
  const { createQpdfModule, wasmUrl } = await import('./engine.js');
  return (args, input) =>
    invokeModule(createQpdfModule, { locateFile: () => wasmUrl }, args, input);
};

/**
 * Run qpdf once, or refuse with a kind from the taxonomy.
 *
 * The loader is a parameter with a default rather than a constant, so the suites can supply
 * the Node-capable one without the tools knowing there is a choice.
 *
 * A failure to *load* the engine is `EngineFailure` with no exit code, which is the honest
 * answer: nothing ran, so there is no status, and the capability is the one the adapter
 * provides. REL-03's explanatory message comes from the kind.
 */
export async function invokeQpdf(
  args: readonly string[],
  input: Uint8Array,
  ctx: ToolContext,
  load: QpdfLoader = loadQpdf,
): Promise<QpdfOutcome> {
  ctx.signal.throwIfAborted();

  let invoke: QpdfInvoke;
  try {
    invoke = await load();
  } catch {
    ctx.signal.throwIfAborted();
    throw new ToolErrorException(
      createError('EngineFailure', { capability: 'pdf-structure', exitCode: null }),
    );
  }

  ctx.signal.throwIfAborted();

  try {
    return await invoke(args, input);
  } catch (thrown: unknown) {
    // An abort that landed mid-run is cancellation, not a failure — the same re-check
    // `loadDocument` makes, and for the same reason.
    ctx.signal.throwIfAborted();
    // A `RangeError` here is a failed allocation inside MEMFS, which holds a second copy of
    // the document alongside the engine's own working memory (HW-02, REL-03).
    if (thrown instanceof RangeError) {
      throw new ToolErrorException(createError('OutOfMemory', { stage: 'process' }));
    }
    // Anything else is the engine having aborted rather than exited, which `callMain` reports
    // by throwing rather than by returning a status.
    throw new ToolErrorException(
      createError('EngineFailure', { capability: 'pdf-structure', exitCode: null }),
    );
  }
}
