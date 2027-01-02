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
 *
 * ## Why the factory comes from `qpdf.js` and not the package's `qpdf.mjs`
 *
 * The package's ES entry expects `qpdf.js` to run as a classic script: it sets
 * `globalThis.exports = {}`, imports the Emscripten glue for its side effect, and reads the
 * factory back off `globalThis.exports.Module`. A bundler does not run it that way. It sees
 * CommonJS, wraps it in a function with its own `exports` and `module`, and the glue takes its
 * `module.exports = Module` branch instead — so `globalThis.exports.Module` is never set, the
 * entry falls through to a global `createModule` that does not exist, and every run in a built
 * site failed with `ReferenceError: createModule is not defined`, reported to the user as an
 * engine failure. Node took the entry's other branch, `require('./qpdf.js')`, which is why no
 * suite saw it: the break was only in the browser, only after a build. Found in the launch
 * review by running Protect PDF in a browser against `dist`.
 *
 * Importing the glue itself is the path both environments already shared: its default export
 * is `module.exports`, which is the factory, in the bundle and in Node alike.
 */

export { default as createQpdfModule } from '@jspawn/qpdf-wasm/qpdf.js';
export { default as wasmUrl } from '@jspawn/qpdf-wasm/qpdf.wasm?url';
