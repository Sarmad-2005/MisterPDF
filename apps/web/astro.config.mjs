// @ts-check
/**
 * The public site — DC-01, DC-02, FR-500, PR-01, PR-03.
 *
 * Static output, which is not a preference: DC-01 requires tool routes to be served as
 * pre-rendered documents, complete without client-side script execution, and FR-500
 * requires them to be indexable without it. Astro ships no JavaScript for a page until
 * something on it asks for some, which is PR-03's 150KB transfer budget rather than an
 * optimisation applied to it afterwards.
 *
 * `site` is deliberately not set here. A canonical URL is configuration (FR-503, INV-4) and
 * `packages/config` reads it, but this file is loaded before Astro has loaded `.env`, so
 * importing the config module here would fail at a point where the error is least legible.
 * The pages read it in their frontmatter instead, where the environment is in place.
 */
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';

/**
 * Where `.env` lives: the workspace root, not this directory.
 *
 * `.env.example` is the single register of every variable the system reads (INV-4), and it
 * sits at the root beside the Makefile. Astro looks for `.env` next to its own config by
 * default, so without this the web tier would need a second copy — which is how one of them
 * ends up stale and a limit changes in the file nobody edited.
 */
const workspaceRoot = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig({
  output: 'static',
  // Preact rather than React: ~3KB against ~45KB, and 42KB is a quarter of PR-03's budget
  // spent on an ecosystem nothing in packages/ui uses.
  integrations: [preact()],
  // No image optimisation, stated rather than implied. Astro's default service is sharp,
  // whose prebuilt libvips binaries are LGPL-3.0-or-later; the licence gate refuses that as
  // unrecognised and the project has no position on LGPL. Nothing here needs it, so the
  // dependency is excluded in pnpm-workspace.yaml and this makes the absence deliberate.
  image: { service: { entrypoint: 'astro/assets/services/noop' } },
  // The canonical URL a route declares is `/merge-pdf` (FR-503), so that is the address it
  // has to be served at. Astro's default emits `/merge-pdf/index.html`, served at
  // `/merge-pdf/`, and a canonical that disagrees with the served address by a trailing
  // slash is the quiet version of the problem `requiredOrigin` refuses loudly in
  // packages/config: nothing fails, and the link equity DC-03 exists to consolidate is split
  // across two addresses.
  trailingSlash: 'never',
  build: {
    format: 'file',
    // One stylesheet in the document rather than a request for it. The site's CSS is small
    // enough that a round trip costs more than the bytes, and a late stylesheet is a
    // layout shift (PR-02).
    inlineStylesheets: 'always',
  },
  devToolbar: { enabled: false },
  vite: { envDir: workspaceRoot },
});
