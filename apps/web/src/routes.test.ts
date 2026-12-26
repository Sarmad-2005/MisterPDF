/**
 * INV-5: routes, navigation, the sitemap and metadata come from the registry.
 *
 * The test the invariant names, and the change that introduces routes owes it. It fails on a
 * mismatch in **both** directions — a registry entry with no route, and a route with no
 * registry entry — because the two are different mistakes and only one of them is the one
 * people expect.
 *
 * ## How a mismatch can actually happen here
 *
 * There is one dynamic page, `[tool].astro`, whose `getStaticPaths` maps `TOOL_REGISTRY`, so
 * an entry cannot fail to produce a document. What can fail is the *address*: the route is
 * generated from `id` while the canonical URL, the sitemap and every link use `path`. An
 * entry whose `path` is not `/<id>` therefore generates a page at one address and advertises
 * another — a 404 in the sitemap, a canonical URL pointing at nothing, and nothing failing
 * at build time. That is the registry/route mismatch in this arrangement, and it is asserted
 * below.
 *
 * The other direction is a page file somebody wrote by hand. A tool route written as its own
 * `.astro` file would work perfectly and be invisible to the registry, so navigation and the
 * sitemap would not know about it — which is the failure INV-5 exists to prevent. Any page
 * that is not the generated one or a known non-tool page fails here.
 *
 * ## Why this reads source files
 *
 * An `.astro` file cannot be imported into a test without Astro's own compiler, and standing
 * one up here would mean the test could pass on a page that does not build. Reading the
 * sources is cruder and checks the thing that matters: which files exist, and what they
 * derive their paths from.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_REGISTRY, en, type StringId } from '@misterpdf/core';

const webRoot = join(process.cwd(), 'apps/web/src');
const pagesRoot = join(webRoot, 'pages');

/** The page that generates every tool route. */
const GENERATED_PAGE = '[tool].astro';

/**
 * Pages that are legitimately not tool routes.
 *
 * An allowlist rather than a pattern, so that adding one is a decision taken here. A new
 * page appearing without a line in this list is the "route with no registry entry" case.
 */
const NON_TOOL_PAGES = new Set(['index.astro', 'sitemap.xml.ts']);

const pageFiles = readdirSync(pagesRoot);
const sourceOf = (name: string): string => readFileSync(join(pagesRoot, name), 'utf8');

describe('registry and routes agree, in both directions', () => {
  it('reads the pages directory, so an empty scan cannot pass', () => {
    expect(pageFiles).toContain(GENERATED_PAGE);
    expect(TOOL_REGISTRY.length).toBeGreaterThan(0);
  });

  // Direction one: a registry entry with no route.
  it.each(TOOL_REGISTRY)('$id is served at the path it advertises', (tool) => {
    // The route is generated from `id`; the canonical URL, the sitemap and every link use
    // `path`. If these disagree, the page exists at an address nothing points to.
    expect(tool.path).toBe(`/${tool.id}`);
  });

  it('generates its paths from the registry rather than listing them', () => {
    const source = sourceOf(GENERATED_PAGE);
    expect(source).toContain('getStaticPaths');
    expect(source).toContain('TOOL_REGISTRY');
    // The parameter name has to match the file name, or Astro generates nothing.
    expect(source).toContain('params: { tool: tool.id }');
  });

  // Direction two: a route with no registry entry.
  it('has no hand-written page beyond the generated one', () => {
    const unexpected = pageFiles.filter(
      (name) => name !== GENERATED_PAGE && !NON_TOOL_PAGES.has(name),
    );
    expect(unexpected).toEqual([]);
  });

  it('builds navigation and the sitemap from the registry too', () => {
    // INV-5 names all four: routes, navigation, the sitemap and metadata. A sitemap with a
    // hand-maintained list is the same mistake as a hand-written route.
    expect(sourceOf('sitemap.xml.ts')).toContain('TOOL_REGISTRY');
    expect(sourceOf('index.astro')).toContain('TOOL_REGISTRY');
  });

  it('takes its metadata from the registry and the catalogue, not from the page', () => {
    const source = sourceOf(GENERATED_PAGE);
    // FR-503: title, description, canonical URL, structured data.
    expect(source).toContain("t('title')");
    expect(source).toContain("t('meta-description')");
    expect(source).toContain('canonical');
    expect(source).toContain('FAQPage');
    // The canonical URL is built from configuration, never written down (INV-4, FR-503).
    expect(source).toContain('config.web.publicOrigin');
  });

  it('renders every catalogue key the registry promises a route has', () => {
    // The route reads `tool.<id>.<suffix>`. `StringCatalogue` makes a missing key a compile
    // error, but only for keys something actually names — this checks the page names the
    // ones the registry's content test asserts exist.
    const source = sourceOf(GENERATED_PAGE);
    for (const suffix of ['heading', 'summary', 'steps.heading', 'about.body', 'privacy.body']) {
      expect(source, suffix).toContain(`t('${suffix}')`);
    }
  });
});

/**
 * UI-11, where ESLint cannot reach.
 *
 * The rule that catches inline prose is scoped to `.ts` and `.tsx`, because the boundary
 * rules would need an Astro parser this project does not install. `.astro` files are
 * precisely the ones that would otherwise accumulate page copy, so the tripwire is restated
 * here rather than quietly dropped.
 */
describe('no prose outside the catalogue', () => {
  const astroFiles = [
    ...pageFiles.filter((name) => name.endsWith('.astro')).map((name) => ({ name, dir: pagesRoot })),
    ...readdirSync(join(webRoot, 'layouts'))
      .filter((name) => name.endsWith('.astro'))
      .map((name) => ({ name, dir: join(webRoot, 'layouts') })),
  ];

  it('found the files it is meant to be checking', () => {
    expect([...astroFiles.map((file) => file.name)].sort()).toEqual(
      ['[tool].astro', 'Base.astro', 'index.astro'].sort(),
    );
  });

  it.each(astroFiles)('$name contains no sentence-shaped literal', ({ name, dir }) => {
    const source = readFileSync(join(dir, name), 'utf8')
      // Comments first: this file's own documentation is prose about prose.
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

    // The same shape the lint rule looks for: initial capital, a space, long enough not to
    // be an identifier. Attribute values that are vocabulary rather than words are exempt by
    // being listed, so adding one is a decision rather than a loosening.
    const allowed = new Set([
      'UtilitiesApplication',
      'Requires JavaScript',
      'WebApplication',
      'FAQPage',
    ]);
    const literals = [...source.matchAll(/'([A-Z][^'\n]{19,})'/g)].map((match) => match[1] ?? '');
    expect(literals.filter((literal) => !allowed.has(literal))).toEqual([]);
  });
});

/**
 * FR-501, by where the code lives.
 *
 * The engine must load on interaction rather than on page load. The arrangement that makes
 * that true is that pdf-lib is reachable only from the worker entry point, so it lands in the
 * worker's chunk and is fetched when the worker is constructed. An import of
 * `@misterpdf/tools-client` from the island would put 166KB of engine into the page's own
 * bundle and the requirement would fail silently — the page would still work.
 */
describe('FR-501: the engine loads on interaction', () => {
  const island = readFileSync(join(webRoot, 'islands/MergePdfTool.tsx'), 'utf8');
  const worker = readFileSync(join(webRoot, 'workers/merge-pdf.worker.ts'), 'utf8');

  it('keeps the engine out of the page bundle', () => {
    expect(island).not.toContain("from '@misterpdf/tools-client'");
    expect(island).not.toContain("from 'pdf-lib'");
  });

  it('reaches the engine only through the worker entry point', () => {
    expect(worker).toContain("from '@misterpdf/tools-client'");
    expect(worker).toContain('serveToolModule');
  });

  it('constructs the worker from a module URL, so the bundler emits its own chunk', () => {
    expect(island).toContain('new Worker(new URL(');
    expect(island).toContain("type: 'module'");
  });

  /**
   * INV-4, and a bug that would only appear in a browser.
   *
   * `packages/config` reads the environment, and a browser bundle has only the `PUBLIC_`
   * prefixed part of it — so an island importing the config module would compile, build, and
   * then fail at runtime on a visitor's phone. The route reads the configuration at build
   * time and passes the numbers in as props.
   */
  it('does not read configuration from client code', () => {
    expect(island).not.toContain("from '@misterpdf/config'");
  });
});

describe('route content', () => {
  it('states the privacy claim in the pre-rendered document', () => {
    // UI-09 asks for a persistent indicator, and FR-100 is the product's differentiator. Both
    // are worth least if they appear only once processing has started.
    const source = sourceOf(GENERATED_PAGE);
    expect(source).toContain("ui('intake.no-upload-notice')");
    expect(en['intake.no-upload-notice' as StringId].length).toBeGreaterThan(20);
  });
});
