/**
 * Types for `@jspawn/qpdf-wasm`, which ships none — FR-116, FR-117, INV-2.
 *
 * The package is qpdf 11.0.0 compiled to WebAssembly by Emscripten and published as
 * minified glue with no declarations. Everything below was established by driving the real
 * module rather than read out of documentation, because the published build does not match
 * the documentation in two places that matter and both are recorded here.
 *
 * ## Why `instantiateWasm` and not `wasmBinary`
 *
 * Emscripten's usual escape hatch for "I already have the bytes" is `Module.wasmBinary`, and
 * **this build does not read it**. Grepping the glue finds no occurrence of the name: the
 * only branch is `isDataURI(wasmPath) || wasmPath.startsWith('file://') || typeof fetch !==
 * 'function' ? instantiateArrayBuffer(...) : fetch(...)`. Under Node that branch reaches
 * `fetch` with a bare filesystem path and throws `ERR_INVALID_URL`, which is what a test
 * supplying `wasmBinary` actually gets.
 *
 * `instantiateWasm` is checked first and unconditionally, so it is the seam that works. The
 * suites use it; the browser does not, and takes `locateFile` instead.
 *
 * ## Why `print` and `printErr` are absent
 *
 * The usual output hooks are not in this build either — `out` and `err` are bound straight
 * to `console.log` and `console.warn` at module scope. The diagnostics are nonetheless
 * needed, because qpdf exits 2 for a wrong password and 2 for a damaged file and the exit
 * code cannot tell them apart (measured; see `errors.ts`). `FS.init` is what redirects them,
 * and it has to run inside `preRun`: called after the runtime has started it throws
 * `ENOTDIR`, because the standard streams exist by then.
 *
 * Declared locally rather than in a shared `types/` directory: this is the only package that
 * loads qpdf, and a declaration beside the one loader is a declaration that cannot drift
 * away from the code it describes.
 */

declare module '@jspawn/qpdf-wasm' {
  /** As much of Emscripten's MEMFS as one qpdf invocation needs. */
  export interface QpdfFileSystem {
    /**
     * Redirect the standard streams. Only legal from `preRun`.
     *
     * Each sink is called with one character code at a time, and with `null` at
     * end-of-stream — a line is assembled by the caller.
     */
    init(
      input: null,
      output: (code: number | null) => void,
      error: (code: number | null) => void,
    ): void;
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
  }

  export interface QpdfModuleOptions {
    /** Required. Without it the glue runs qpdf's `main` with no arguments on load. */
    readonly noInitialRun: boolean;
    /** Hooks run after the filesystem exists and before `main` may be called. */
    preRun?: readonly (() => void)[];
    /** Where the glue should look for `qpdf.wasm`. The browser's path. */
    readonly locateFile?: (path: string) => string;
    /**
     * Instantiate the module from bytes the caller already holds. The suites' path.
     *
     * Returns `{}` and calls `onSuccess` later, which is Emscripten's asynchronous form.
     */
    readonly instantiateWasm?: (
      imports: WebAssembly.Imports,
      onSuccess: (instance: WebAssembly.Instance) => void,
    ) => Record<string, never>;
    /** Set by the glue once the filesystem exists, which is why `preRun` can reach it. */
    FS?: QpdfFileSystem;
  }

  export interface QpdfModule {
    readonly FS: QpdfFileSystem;
    /**
     * Run qpdf's `main` and return its exit status.
     *
     * **Once per module.** qpdf's `main` leaves static state behind and Emscripten does not
     * reset it, so a second call returns a status that belongs to neither invocation:
     * measured, `--is-encrypted` on a plainly encrypted document returns 2 on a reused
     * instance and the correct 0 on a fresh one. `invokeQpdf` loads per invocation for that
     * reason and no other.
     */
    callMain(args: readonly string[]): number;
  }

  export default function createQpdfModule(options: QpdfModuleOptions): Promise<QpdfModule>;
}

/**
 * The Emscripten glue itself, which is what `engine.ts` imports: a CommonJS module whose
 * `module.exports` is the same factory the package's ES entry hands out, reached without the
 * entry's global-scope handoff that a bundler breaks.
 */
declare module '@jspawn/qpdf-wasm/qpdf.js' {
  import type { QpdfModule, QpdfModuleOptions } from '@jspawn/qpdf-wasm';

  export default function createQpdfModule(options: QpdfModuleOptions): Promise<QpdfModule>;
}

declare module '@jspawn/qpdf-wasm/qpdf.wasm?url' {
  /**
   * The engine binary's URL, emitted as a build asset.
   *
   * `?url` is Vite's asset form and is what keeps 1.27MB of WebAssembly out of every chunk:
   * the import contributes a string, the file is emitted beside the bundle, and the browser
   * fetches it when `locateFile` is asked. Writing the path by hand would put a host or a
   * directory layout into a tool module, which is INV-4's grep check as well as a file that
   * moves whenever the build output does.
   */
  const url: string;
  export default url;
}
