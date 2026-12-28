/**
 * Driving the real qpdf from a suite — FR-116, FR-117.
 *
 * The suites for Protect and Unlock exercise the engine itself. They encrypt a document with
 * AES-256 and decrypt it again, they hand it the wrong password and assert the kind that comes
 * back, and they feed it damaged files to pin the message fragments `qpdf/errors.ts` matches
 * on. None of that is worth anything against a stand-in: what is being asserted is how *qpdf*
 * behaves, and a fake would assert how the fake behaves.
 *
 * ## What is replaced, and what is not
 *
 * Only how 1.27MB of WebAssembly arrives. The browser's loader hands the glue a URL and lets
 * it fetch; under Node that path reaches `fetch` with a bare filesystem path and throws
 * `ERR_INVALID_URL`, because this build's environment detection takes the Node branch for
 * `__dirname` and the browser branch for instantiation. Emscripten's usual answer,
 * `Module.wasmBinary`, is **not read by this build** — the name does not occur in the glue.
 * `instantiateWasm` is, so that is the seam, and everything past it is the same engine running
 * the same arguments through the same `invokeModule`.
 *
 * ## Why the module is compiled once
 *
 * `invokeQpdf` loads per invocation, because qpdf's `main` leaves static state behind
 * (`qpdf/program.ts` explains). Compiling 1.27MB of WebAssembly per invocation on top of that
 * would make these suites minutes long. A compiled `WebAssembly.Module` carries no instance
 * state, so it is compiled once here and instantiated per invocation, which is the part that
 * has to be fresh.
 *
 * Test-only. Nothing outside a `*.test.ts` imports this, and `apps/web` never sees it: the
 * browser's loader is `loadQpdf`, which names neither `node:fs` nor this file.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import createQpdfModule from '@jspawn/qpdf-wasm';

import { invokeModule, type QpdfLoader } from '../qpdf/program.js';

/** Where the installed engine's binary is, resolved rather than written down. */
function wasmPath(): string {
  const require = createRequire(import.meta.url);
  // The manifest rather than the entry point: the entry is `qpdf.js`, whose directory is what
  // is wanted, and resolving the manifest gets there without depending on which of the
  // package's three entry points the resolver prefers.
  return join(dirname(require.resolve('@jspawn/qpdf-wasm/package.json')), 'qpdf.wasm');
}

/** Compiled once; see the heading. */
let compiled: Promise<WebAssembly.Module> | undefined;

function engineModule(): Promise<WebAssembly.Module> {
  compiled ??= WebAssembly.compile(readFileSync(wasmPath()));
  return compiled;
}

/**
 * A `QpdfLoader` that works under Node, over the real engine.
 *
 * Passed to a tool as its loader parameter, which is the one argument these tools take that
 * the browser never supplies.
 */
export const loadQpdfForTests: QpdfLoader = async () => {
  const engine = await engineModule();
  return (args, input) =>
    invokeModule(
      createQpdfModule,
      {
        instantiateWasm: (imports, onSuccess) => {
          // Emscripten's asynchronous form: hand back an empty exports object now and call
          // `onSuccess` when the instance exists.
          void WebAssembly.instantiate(engine, imports).then((instance) => {
            onSuccess(instance);
          });
          return {};
        },
      },
      args,
      input,
    );
};
