/**
 * FR-501, against the built output — FR-116, FR-117, PR-01, PR-03.
 *
 * `routes.test.ts` asserts the *arrangement* that is supposed to keep an engine out of a page's
 * bundle: the island value-imports nothing from the tools package, and reaches the engine only
 * by constructing a worker from a module URL. That is a claim about source, and source is not
 * what a visitor downloads. A bundler is free to hoist a dynamic import into the chunk that
 * reaches it, and when it does, every assertion in that file still passes and the requirement
 * has silently failed — the route would work, just slower on every first visit.
 *
 * So this reads `dist`. It is the only test in the project that does, and the reason is that
 * qpdf is 1.27MB of WebAssembly: on the 3G connection the budgets are measured over, putting it
 * anywhere shared would cost every route in the product several seconds of blank screen to
 * serve two of them.
 *
 * ## What it needs, and what happens without it
 *
 * A build. `make verify` runs `make build` before `make test` for this test and no other
 * reason; running `vitest` by hand against a tree with no `dist` gets a failure that says to
 * build, rather than a pass that means nothing. It deliberately does not build for itself:
 * spawning a process outside `packages/engines` is INV-2, lint rule and graph rule both, and a
 * test is not an exception to an invariant.
 *
 * A stale `dist` is the one failure mode this cannot see. It is the same exposure `make build`
 * has always had, and the gate rebuilds, so the window is a developer who edited a tool and ran
 * `vitest` without building — who gets a stale pass rather than a stale failure. Worth stating;
 * not worth a content hash of the source tree to close.
 *
 * ## pdf-lib too, since Batch F
 *
 * This file first asserted qpdf alone, and said why: pdf-lib's equivalent did not hold. Two
 * islands value-import constants from `@misterpdf/tools-client`, and the thumbnail renderer
 * value-imports `classifyRenderFailure` from it, and with nothing telling the bundler the
 * package was free of side effects, each of those imports kept the whole package index — pdf-lib
 * included — in a page chunk. Twelve routes loaded 175KB of pdf-lib, compressed, before the
 * page was interactive: over PR-03's whole first-load budget by itself, for a library those
 * pages never call.
 *
 * `"sideEffects": false` in `packages/tools-client/package.json` is the fix, and it is the true
 * statement: no module in the package does anything when imported but define things. The last
 * block below is what keeps it true — a module that acquires a top-level side effect, or a page
 * that reaches pdf-lib some other way, fails here rather than in a visitor's download.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_REGISTRY } from '@misterpdf/core';

const webRoot = join(process.cwd(), 'apps/web');
const distRoot = join(webRoot, 'dist');
const assetsRoot = join(distRoot, '_astro');
const toolsClientRoot = join(process.cwd(), 'packages/tools-client/src');

/**
 * A reference to the engine binary, which is the thing FR-501 is actually about.
 *
 * Not the bare word. `/qpdf/i` was the first version of this and it matched **every** chunk
 * containing pdf-lib, because the Standard-14 font data pdf-lib embeds as base64 contains the
 * run `RDqpdF8I`. A case-insensitive four-letter search over a megabyte of base64 finds
 * whatever it likes; the lesson is that a marker scanning minified output has to be shaped like
 * something a bundler emits rather than like a word.
 *
 * The emitted asset is named `qpdf-<hash>.wasm` and the glue asks `locateFile` for `qpdf.wasm`,
 * so a reference to either is a chunk that can cause 1.27MB to be fetched — which is the
 * property worth asserting. Base64 would have to contain that whole shape to collide.
 */
const QPDF = /qpdf[A-Za-z0-9_.-]*\.wasm/;

/**
 * Which tools reach the engine, derived rather than listed.
 *
 * A hand-written list would be a third place the answer lives and the one that goes stale when
 * FR-117 lands. A tool reaches qpdf exactly when one of its own modules imports the adapter, so
 * that is what is read. The `pathNot` shape of it — every *other* client-tier tool must be free
 * of the engine — is the half that actually enforces the requirement.
 */
function toolsReachingQpdf(): readonly string[] {
  return readdirSync(toolsClientRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) =>
      readdirSync(join(toolsClientRoot, entry.name))
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
        .some((name) =>
          readFileSync(join(toolsClientRoot, entry.name, name), 'utf8').includes("from '../qpdf/"),
        ),
    )
    .map((entry) => entry.name);
}

/** Every built JavaScript chunk, by file name. */
function builtChunks(): readonly string[] {
  return readdirSync(assetsRoot).filter((name) => name.endsWith('.js') || name.endsWith('.mjs'));
}

const chunkText = (name: string): string => readFileSync(join(assetsRoot, name), 'utf8');

/**
 * Every chunk a page loads, following imports as the browser would.
 *
 * A page's HTML names its entry scripts; each chunk names the chunks it imports. The closure of
 * that is what a visitor's browser actually fetches before the page is interactive, and it is
 * the set an engine must not be in. Following only the HTML would miss an engine one import
 * away, which is precisely how this requirement gets broken.
 */
function pageChunkClosure(page: string): readonly string[] {
  const html = readFileSync(join(distRoot, page), 'utf8');
  const queue = [...html.matchAll(/_astro\/([A-Za-z0-9._-]+\.m?js)/g)].map((match) => match[1] ?? '');
  const seen = new Set<string>();

  while (queue.length > 0) {
    const next = queue.pop();
    if (next === undefined || next === '' || seen.has(next)) continue;
    if (!existsSync(join(assetsRoot, next))) continue;
    seen.add(next);
    for (const match of chunkText(next).matchAll(/["'`]\.\/([A-Za-z0-9._-]+\.m?js)["'`]/g)) {
      queue.push(match[1] ?? '');
    }
  }

  return [...seen];
}

const clientTools = TOOL_REGISTRY.filter((tool) => tool.tier === 'client');

describe('the site was built, so this is reading something', () => {
  it('has a dist directory to read', () => {
    // A missing build is a failure rather than a skip: a skipped bundle assertion is a bundle
    // assertion that was not made, and this is the only place the requirement is checked
    // against what a visitor downloads. `make build`, or `make verify`, which runs it.
    expect(existsSync(assetsRoot), `no build at ${distRoot} — run \`make build\``).toBe(true);
  });

  it('built a page per registry entry', () => {
    // The same correspondence `routes.test.ts` asserts over sources, restated over output, so
    // that a page missing from the build cannot make a per-page assertion below vacuous.
    for (const tool of TOOL_REGISTRY) {
      expect(existsSync(join(distRoot, `${tool.id}.html`)), tool.id).toBe(true);
    }
  });

  it('found chunks and a closure to walk', () => {
    expect(builtChunks().length).toBeGreaterThan(5);
    for (const tool of clientTools) {
      expect(pageChunkClosure(`${tool.id}.html`).length, tool.id).toBeGreaterThan(0);
    }
  });
});

describe('FR-501: qpdf is fetched on interaction, from its own two routes', () => {
  it('knows which tools reach the engine, and it is not none of them', () => {
    // Derived from the tool sources. If this came back empty every assertion below would pass
    // by describing nothing.
    const reaching = toolsReachingQpdf();
    expect(reaching.length).toBeGreaterThan(0);
    expect(reaching).toContain('protect-pdf');
  });

  it('emits the engine as a fetched asset rather than inlining it', () => {
    // Inlined as base64 it would be about 1.7MB of JavaScript in a chunk, which is the failure
    // this is most worth catching: it would still work.
    const wasm = readdirSync(assetsRoot).filter((name) => name.endsWith('.wasm') && QPDF.test(name));
    expect(wasm.length).toBeGreaterThan(0);
  });

  it('keeps the engine out of every page bundle, on every route', () => {
    // The requirement itself. Not "the island does not import it" — what a visitor downloads
    // before the page is interactive, including everything one import further on.
    for (const tool of clientTools) {
      for (const chunk of pageChunkClosure(`${tool.id}.html`)) {
        expect(chunkText(chunk), `${tool.id} loads ${chunk}, which names the engine`).not.toMatch(
          QPDF,
        );
      }
    }
  });

  it('keeps the engine out of the index, which is where most visitors land', () => {
    for (const chunk of pageChunkClosure('index.html')) {
      expect(chunkText(chunk), `the index loads ${chunk}`).not.toMatch(QPDF);
    }
  });

  it('puts the engine only in the workers of the tools that reach it', () => {
    const reaching = new Set(toolsReachingQpdf());
    const workers = builtChunks().filter((name) => name.includes('.worker-'));
    expect(workers.length).toBeGreaterThan(clientTools.length - 2);

    for (const worker of workers) {
      const tool = worker.slice(0, worker.indexOf('.worker-'));
      const names = QPDF.test(chunkText(worker));
      // Both directions. A worker that should carry the engine and does not is a route that
      // cannot run; a worker that should not and does is 355KB over the wire for nothing, which
      // is the mistake a shared static import would make in every one of them at once.
      expect(names, `${worker} ${names ? 'names' : 'does not name'} the engine`).toBe(
        reaching.has(tool),
      );
    }
  });

  it('gives the engine to no chunk a page can reach, anywhere in the build', () => {
    // The strongest form, and the one that would catch a bundler hoisting the dynamic import
    // into a shared chunk: the only files naming qpdf at all are the workers of the tools that
    // reach it, plus the binary itself.
    const reaching = new Set(toolsReachingQpdf());
    const naming = builtChunks().filter((name) => QPDF.test(chunkText(name)));
    const unexpected = naming.filter((name) => {
      if (!name.includes('.worker-')) return true;
      return !reaching.has(name.slice(0, name.indexOf('.worker-')));
    });
    expect(unexpected).toEqual([]);
  });
});

/**
 * pdf-lib's own producer string, which it carries as a default and every chunk containing the
 * library therefore contains. Shaped like something only pdf-lib emits, for the reason `QPDF`
 * is: pdf.js, which pages do load lazily to draw thumbnails, has classes called `PDFDocument`
 * too, and a marker that matched them would fail every page for the wrong engine.
 */
const PDF_LIB = /Hopding\/pdf-lib/;

describe('PR-03, FR-501: pdf-lib is in the workers and nowhere a page loads', () => {
  it('finds pdf-lib somewhere, or this asserts nothing', () => {
    const carrying = builtChunks().filter((name) => PDF_LIB.test(chunkText(name)));
    expect(carrying.length).toBeGreaterThan(0);
    for (const chunk of carrying) {
      // Only ever a worker: the tools run off the main thread (PR-12), and a shared chunk
      // carrying the library is the shape the bug took.
      expect(chunk, `${chunk} carries pdf-lib and is not a worker`).toContain('.worker-');
    }
  });

  it('keeps pdf-lib out of every page bundle, on every route', () => {
    for (const tool of clientTools) {
      for (const chunk of pageChunkClosure(`${tool.id}.html`)) {
        expect(chunkText(chunk), `${tool.id} loads ${chunk}, which carries pdf-lib`).not.toMatch(
          PDF_LIB,
        );
      }
    }
  });

  it('keeps pdf-lib out of the index', () => {
    for (const chunk of pageChunkClosure('index.html')) {
      expect(chunkText(chunk), `the index loads ${chunk}`).not.toMatch(PDF_LIB);
    }
  });
});
