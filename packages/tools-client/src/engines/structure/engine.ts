/**
 * The qpdf import boundary — FR-116, FR-117, FR-501.
 *
 * Two lines of real code, and the file exists for where they are rather than for what they
 * do. `program.ts` reaches this module with `await import('./engine.js')` and nothing else in
 * the package names `@jspawn/qpdf-wasm` at all, so everything qpdf — 1.27MB of WebAssembly,
 * 53KB of glue and the URL of the first — sits behind one dynamic boundary and lands in a
 * chunk of its own.
 *
 * ## Why the asset import is static here rather than dynamic there
 *
 * `import wasmUrl from '...?url'` is the bundler's asset form: it emits `qpdf.wasm` beside
 * the build and contributes a string. Written as a dynamic import inside `program.ts` it
 * would be a dynamic import of an asset, which is not the supported spelling; written as a
 * static import *in* `program.ts` the string would travel into every chunk that reaches that
 * file, which is every tool's worker. A module that is only ever reached dynamically can hold
 * a static import of either kind, and both end up where the engine does.
 *
 * So the whole of the arrangement FR-501 needs is the one `await import` in `program.ts`, and
 * this file is what makes that one boundary sufficient. `apps/web/src/bundle.test.ts` checks
 * it against the built output.
 */

export { default as createQpdfModule } from '@jspawn/qpdf-wasm';
export { default as wasmUrl } from '@jspawn/qpdf-wasm/qpdf.wasm?url';
