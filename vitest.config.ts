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
 *
 * ## Why the container suites are a project of their own, run one file at a time
 *
 * These suites start real containers — engine programs at the 2 GB, 512-process limits the
 * product uses — and skip where there is no runtime. Run in parallel with each other they
 * oversubscribe the daemon: on Docker Desktop's default 8 GB VM, five engine suites at
 * once left jobs queued past their deadlines, and the failures looked like isolation bugs
 * when they were contention. So they run after everything else, serially. On a machine
 * without Docker they all skip and this costs nothing.
 */

import { defineConfig } from 'vitest/config';

/**
 * Suites that start real containers. A new one belongs here, or it competes for the daemon;
 * `scripts/container-suites.test.ts` fails on a suite that starts containers and is not listed.
 */
export const CONTAINER_SUITES = [
  'packages/engines/src/sandbox/container.test.ts',
  'packages/engines/src/qpdf/qpdf.test.ts',
  'packages/engines/src/qpdf/scan.container.test.ts',
  'packages/engines/src/libreoffice/libreoffice.test.ts',
  'packages/engines/src/tesseract/tesseract.test.ts',
  'packages/engines/src/pdfium/pdfium.test.ts',
  'packages/engines/src/docling/docling.test.ts',
  'packages/engines/src/chromium/chromium.test.ts',
  'apps/api/src/main/workers.test.ts',
  'apps/api/src/services/jobs/conversions.container.test.ts',
];

export default defineConfig({
  resolve: {
    alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }],
  },
  test: {
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: { name: 'suites', exclude: ['**/node_modules/**', '**/dist/**', ...CONTAINER_SUITES] },
      },
      {
        extends: true,
        test: {
          name: 'containers',
          include: CONTAINER_SUITES,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
