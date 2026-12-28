/**
 * Test configuration — the one thing the suites need that the defaults do not give.
 *
 * There was no config file until pdf.js arrived, and this holds exactly one decision.
 *
 * ## Why pdf.js is aliased to its legacy build under test
 *
 * pdf.js ships two builds. The modern one is what the browser gets and what
 * `packages/tools-client` imports; it **does not run in Node**, which is not a guess — it
 * throws `hashOriginal.toHex is not a function` on the first `getDocument`, because it relies
 * on a `Uint8Array` method Node 24 does not expose, and the library prints a warning telling
 * you to use the legacy build in Node. The legacy build parses the same documents, raises the
 * same exceptions with the same names, and is what pdf.js itself prescribes here.
 *
 * So the alias is scoped to tests and the source stays honest: a tool imports `pdfjs-dist`,
 * the browser gets the modern build, and the suites that exercise the real engine against a
 * damaged or encrypted document get a build that runs where they run. Astro's build reads
 * `astro.config.mjs` and never this file, so production is untouched.
 *
 * What the alias does not buy is rendering. Node has no canvas, so `page.render` fails
 * whichever build is loaded — which is why `rasterisePages` takes its drawer as a seam and
 * `raster/canvas.ts` is kept small enough to be read instead of tested.
 */

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }],
  },
  test: {
    passWithNoTests: true,
  },
});
