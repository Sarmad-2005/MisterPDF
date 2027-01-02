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
 * an entry cannot fail to produce a document. Three things can still go wrong, and each has
 * its own block below.
 *
 *   - **The address.** The route is generated from `id` while the canonical URL, the sitemap
 *     and every link use `path`. An entry whose `path` is not `/<id>` generates a page at one
 *     address and advertises another — a 404 in the sitemap, a canonical URL pointing at
 *     nothing, and nothing failing at build time.
 *   - **A page somebody wrote by hand.** A tool route written as its own `.astro` file would
 *     work perfectly and be invisible to the registry, so navigation and the sitemap would
 *     not know about it. That is the failure INV-5 exists to prevent.
 *   - **The island.** A client-tier tool with no mount file renders as a page with an
 *     explanation and no tool on it. Nothing else notices: the document is valid, the content
 *     is there, and the one thing the visitor came for is missing.
 *
 * ## The property this is really asserting
 *
 * That adding a tool touches no routing code. It is checked directly rather than inferred:
 * the shared route sources are scanned for any tool identifier, and finding one means a
 * forty-second tool would have to be added to that file too. It is the assertion that failed
 * before `../islands/mounts` existed — `[tool].astro` carried a `tool.id ===` branch per tool
 * (D-15), which is exactly the edit the invariant promises nobody has to make.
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
import { TOOL_CATEGORIES, TOOL_IDS, TOOL_REGISTRY, WITHHELD_TOOLS, en, renderString, type StringId } from '@misterpdf/core';

import { HANDLING_PATH, TIER_STATEMENTS, TOOL_TIERS } from './site-pages.js';

const webRoot = join(process.cwd(), 'apps/web/src');
const pagesRoot = join(webRoot, 'pages');
const mountsRoot = join(webRoot, 'islands', 'mounts');
const islandsRoot = join(webRoot, 'islands');
const uiRoot = join(process.cwd(), 'packages/ui/src');

/** The page that generates every tool route. */
const GENERATED_PAGE = '[tool].astro';

/**
 * Pages that are legitimately not tool routes.
 *
 * An allowlist rather than a pattern, so that adding one is a decision taken here. A new
 * page appearing without a line in this list is the "route with no registry entry" case.
 */
const NON_TOOL_PAGES = new Set(['index.astro', 'privacy.astro', 'sitemap.xml.ts', 'robots.txt.ts']);

/**
 * Every file that serves all tools at once.
 *
 * The subject of the "names no tool" assertion. A tool identifier in any of these is a tool
 * that had to be added to shared code, which is the thing INV-5 forbids — and the reason the
 * list includes `islands/registry.ts` is that it is the file most likely to acquire one: it
 * is where the per-tool mapping lives, and the temptation is to write the mapping out.
 */
const SHARED_ROUTE_SOURCES = [
  join(pagesRoot, GENERATED_PAGE),
  join(pagesRoot, 'index.astro'),
  join(pagesRoot, 'sitemap.xml.ts'),
  join(pagesRoot, 'robots.txt.ts'),
  join(webRoot, 'islands', 'registry.ts'),
  join(webRoot, 'layouts', 'Base.astro'),
];

const pageFiles = readdirSync(pagesRoot);
const mountFiles = readdirSync(mountsRoot);
const sourceOf = (name: string): string => readFileSync(join(pagesRoot, name), 'utf8');

/**
 * The source with its comments removed.
 *
 * Necessary rather than fastidious, and the same device `packages/tools-client/src/testing`
 * uses for its import scan: a file's own documentation explains why merge needs one prop and
 * split another, and a scan that read prose would call that file a file that names a tool.
 * What is being asserted is about code.
 */
const codeOf = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

/** Every `.tsx` under a root, recursively — the components that are compiled into islands. */
const componentsUnder = (root: string): readonly string[] =>
  readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.tsx'))
    .map((entry) => join(entry.parentPath, entry.name));

/**
 * Everything that hydrates: the islands and the components they are built from.
 *
 * Read by path rather than imported. `packages/ui` is not in `apps/web`'s import graph for
 * the purpose of a scan — what is being asserted is about the text of a source file, and an
 * import would pull Preact into a test that has no DOM to render into.
 */
const hydratedComponents = [...componentsUnder(islandsRoot), ...componentsUnder(uiRoot)];

const clientTools = TOOL_REGISTRY.filter((tool) => tool.tier === 'client');
const serverTools = TOOL_REGISTRY.filter((tool) => tool.tier === 'server');
/** Every tool with an island: each client tool has its own, each server tool mounts the upload one. */
const mountedTools = [...clientTools, ...serverTools];

describe('registry and routes agree, in both directions', () => {
  it('reads the pages directory, so an empty scan cannot pass', () => {
    expect(pageFiles).toContain(GENERATED_PAGE);
    expect(TOOL_REGISTRY.length).toBeGreaterThan(0);
    expect(mountFiles.length).toBeGreaterThan(0);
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
    // The index groups by category, which is the registry field that exists for the set
    // rather than for the tool (DC-03). Deriving the groups is what keeps a forty-first tool
    // from needing a heading written for it.
    const index = sourceOf('index.astro');
    expect(index).toContain('TOOL_CATEGORIES');
    expect(index).toContain('toolsInCategory');
  });

  it('points robots.txt at the generated sitemap, from configuration', () => {
    // FR-500: the routes are meant to be found. A static file in `public/` would hold a
    // hostname, which is INV-4's grep check, and would name the production sitemap from every
    // preview deployment.
    const robots = sourceOf('robots.txt.ts');
    expect(robots).toContain('config.web.publicOrigin');
    expect(robots).toContain('/sitemap.xml');
    expect(pageFiles).toContain('sitemap.xml.ts');
  });

  it('takes its metadata from the registry and the catalogue, not from the page', () => {
    const source = sourceOf(GENERATED_PAGE);
    // FR-503: title, description, canonical URL, structured data.
    expect(source).toContain("t('title')");
    expect(source).toContain("t('meta-description')");
    expect(source).toContain('canonical');
    expect(source).toContain('FAQPage');
    // The schema.org type is the registry's, not the page's: it was `'WebApplication'`
    // written into the template, which is right for both tools that exist and will not stay
    // right when the AI tier arrives (FR-300).
    expect(source).toContain('tool.structuredDataType');
    // The canonical URL is built from configuration, never written down (INV-4, FR-503).
    expect(source).toContain('config.web.publicOrigin');
  });

  it('renders every catalogue key the registry promises a route has', () => {
    // The route reads `tool.<id>.<suffix>` through `toolStringId`, so a mistyped suffix is a
    // compile error rather than a blank heading. This checks the page names the ones the
    // registry's content test asserts exist.
    const source = sourceOf(GENERATED_PAGE);
    for (const suffix of ['heading', 'summary', 'steps.heading', 'about.body', 'privacy.body']) {
      expect(source, suffix).toContain(`t('${suffix}')`);
    }
    expect(source).toContain('toolStringId');
  });
});

/**
 * INV-5's actual claim: adding a tool touches no routing code.
 *
 * The one assertion in this file that is about the next tool rather than about the two that
 * exist. Everything above would still pass if the route template branched on tool identity;
 * this is what fails.
 */
describe('no route code names a tool', () => {
  it('found the shared sources it is meant to be checking', () => {
    for (const path of SHARED_ROUTE_SOURCES) {
      expect(readFileSync(path, 'utf8').length, path).toBeGreaterThan(0);
    }
  });

  it.each(SHARED_ROUTE_SOURCES)('%s mentions no tool identifier in code', (path) => {
    const code = codeOf(readFileSync(path, 'utf8'));
    // Comments are stripped first, deliberately: a file explaining why merge needs one prop
    // and split another is documentation. A file that *reads* `'merge-pdf'` is a branch.
    for (const id of TOOL_IDS) {
      expect(code, `${path} names ${id}`).not.toContain(id);
    }
  });

  it('mounts its island without branching on which tool it is', () => {
    const code = codeOf(sourceOf(GENERATED_PAGE));
    expect(code).toContain('mountFor(tool.id)');
    // The shape D-15 was about. `tool.id ===` is how the branch was written, and it is worth
    // naming precisely so that reintroducing it fails rather than reads as a refactor.
    expect(code).not.toContain('tool.id ===');
  });
});

/**
 * The island, which is the part of a route the registry cannot generate.
 *
 * `packages/core` is a leaf and cannot name a Preact component, so the mapping lives in
 * `apps/web` as one `.astro` file per tool under `islands/mounts`, found by slug. That is a
 * convention, and a convention nothing checks is a convention until the first time somebody
 * misspells a file name — at which point the page renders its explanation, omits the tool,
 * and passes every other test in this file.
 */
describe('every tool has an island, and every island has a tool', () => {
  const mountIds = mountFiles
    .filter((name) => name.endsWith('.astro'))
    .map((name) => name.slice(0, -'.astro'.length));

  it('has a mount for each client-tier and server-tier entry and no others', () => {
    expect([...mountIds].sort()).toEqual([...mountedTools.map((tool) => tool.id)].sort());
  });

  it.each(WITHHELD_TOOLS)('$slug, withheld pending $pendingIssue ($requirement), has no island', ({ slug }) => {
    expect(mountFiles).not.toContain(`${slug}.astro`);
  });

  it.each(mountedTools)('$id has a mount file named for its slug', (tool) => {
    expect(mountFiles, tool.id).toContain(`${tool.id}.astro`);
  });

  it.each(mountedTools)('$id mounts its island with a client directive', ({ id }) => {
    const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
    // `client:load` and not `client:idle`: the file input is real markup in the pre-rendered
    // document, and a picker that opens before anything can use the chosen file is worse than
    // hydrating a moment later (DC-01, UI-02).
    expect(source).toContain('client:load');
    // The directive has to sit beside the import it hydrates. A component arriving from
    // another module fails the build with `NoMatchingImport`, which is the constraint that
    // made this a directory rather than the lookup table D-15 sketched.
    expect(source).toMatch(/^import \{ \w+ \} from '\.\.\/\w+';$/m);
  });

  it.each(mountedTools)('$id is given the input bound its entry declares — D-6', ({ id }) => {
    // Declaring `maximumDocuments` is worth nothing if the mount does not pass it: intake
    // would fall back to whatever the island felt like doing with the extra files, which on
    // `/split-pdf` was discarding them silently. Both halves of the arity travel, and the
    // minimum only where a tool has one worth stating.
    const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
    expect(source).toContain('maximumDocuments={tool.maximumDocuments}');
  });

  it.each(clientTools.filter((tool) => tool.minimumDocuments > 1))(
    '$id is given the minimum its entry declares — D-17',
    ({ id }) => {
      // Only where there is one worth stating: a route whose minimum is one has no
      // affordance to drive and no bound to enforce, and passing it would be passing the
      // absence of a decision. Where there is one it travels twice over — to the affordance
      // that greys out the action, and onward to the tool as an option, which is the half
      // D-17 was still missing. The tool's own test asserts the second hop.
      const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
      expect(source).toContain('minimumDocuments={tool.minimumDocuments}');
    },
  );

  it.each(mountedTools)('$id hands its island configuration as props, never the module', ({ id }) => {
    // INV-4: a browser bundle has only the `PUBLIC_` part of the environment, so an island
    // that imported the config module would build and then fail on a visitor's phone. The
    // mount receives the configuration from the route and passes numbers down.
    const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
    expect(source).toContain("import type { WebConfig } from '@misterpdf/config'");
    expect(source).not.toContain("import { config }");
  });

  it.each(clientTools.filter((tool) => tool.outputShape === 'many-documents'))(
    '$id is given the output bound its entry says it needs',
    ({ id }) => {
      // The correspondence between `outputShape: 'many-documents'` and a bounded output is
      // the registry doing work rather than recording a fact. An interval of 1 over a
      // 4,000-page document asks for 4,000 documents and the device the budgets are measured
      // on does not survive building them (HW-02, REL-03).
      const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
      expect(source).toContain('maxOutputDocuments');
      expect(source).toContain('web.output.maxDocuments');
    },
  );

  it.each(clientTools.filter((tool) => tool.outputShape === 'one-document'))(
    '$id is not given an output bound it has no use for',
    ({ id }) => {
      const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
      expect(source).not.toContain('maxOutputDocuments');
    },
  );
});

/**
 * UI-11, where ESLint cannot reach.
 *
 * The rule that catches inline prose is scoped to `.ts` and `.tsx`, because the boundary
 * rules would need an Astro parser this project does not install. `.astro` files are
 * precisely the ones that would otherwise accumulate page copy, so the tripwire is restated
 * here rather than quietly dropped. The mount files are included: they are the per-tool
 * `.astro` files, which makes them the ones most likely to acquire a label.
 */
describe('no prose outside the catalogue', () => {
  const astroFiles = [
    ...pageFiles.filter((name) => name.endsWith('.astro')).map((name) => ({ name, dir: pagesRoot })),
    ...readdirSync(join(webRoot, 'layouts'))
      .filter((name) => name.endsWith('.astro'))
      .map((name) => ({ name, dir: join(webRoot, 'layouts') })),
    ...mountFiles
      .filter((name) => name.endsWith('.astro'))
      .map((name) => ({ name, dir: mountsRoot })),
  ];

  it('found the files it is meant to be checking', () => {
    expect([...astroFiles.map((file) => file.name)].sort()).toEqual(
      [
        '[tool].astro',
        'Base.astro',
        'index.astro',
        'privacy.astro',
        ...mountedTools.map((tool) => `${tool.id}.astro`),
      ].sort(),
    );
  });

  it.each(astroFiles)('$name contains no sentence-shaped literal', ({ name, dir }) => {
    const source = codeOf(readFileSync(join(dir, name), 'utf8'));

    // The same shape the lint rule looks for: initial capital, a space, long enough not to
    // be an identifier. Attribute values that are vocabulary rather than words are exempt by
    // being listed, so adding one is a decision rather than a loosening.
    const allowed = new Set([
      'UtilitiesApplication',
      'Requires JavaScript',
      'WebApplication',
      'FAQPage',
      'User-agent: *',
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
 * worker's chunk and is fetched when the worker is constructed. A *value* import of
 * `@misterpdf/tools-client` from an island would put 166KB of engine into the page's own
 * bundle and the requirement would fail silently — the page would still work.
 *
 * Checked per island, from the registry rather than from a hand-written list: the island and
 * worker file names follow the slug, which is the same convention the mount files follow and
 * is asserted the same way. Split's island does name `@misterpdf/tools-client`, for its
 * options type only: `verbatimModuleSyntax` erases an `import type` entirely, so it reaches
 * no bundle. That distinction is the one thing this block has to be careful about, and it is
 * asserted rather than assumed.
 */
/**
 * The server tier, where a file does leave the device (FR-200).
 *
 * Three things a server-tier mount must get right that a client one has no counterpart for.
 * It mounts the shared upload island rather than one of its own, so nothing about uploading
 * is written twice; it sends the file to the operation its own id names, which `apps/api`
 * asserts exists with the same formats; and it is given the upload cap and the API's address
 * from configuration, because both change without a redeployment (DC-09, INV-4).
 */
describe('every server-tier tool uploads through the shared island', () => {
  it('has server-tier tools to check', () => {
    expect(serverTools.length).toBeGreaterThan(0);
  });

  it.each(serverTools)('$id mounts the upload island, for its own operation', ({ id }) => {
    const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
    expect(source).toContain("import { UploadTool } from '../UploadTool';");
    expect(source).toContain('toolId={tool.id}');
    expect(source).toContain('acceptedFormats={tool.acceptedFormats}');
  });

  it.each(serverTools)('$id is given the upload cap and the API from configuration', ({ id }) => {
    const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
    expect(source).toContain('maxUploadBytes={web.server.maxUploadBytes}');
    expect(source).toContain('web.server.apiOrigin');
    // The device's own intake limit is the wrong number here: it is a heap budget, and the
    // server refuses what exceeds its cap however much the phone could hold (FR-221).
    expect(source).not.toContain('web.intake');
  });

  it.each(serverTools)('$id starts no worker and loads no engine', ({ id }) => {
    const source = readFileSync(join(mountsRoot, `${id}.astro`), 'utf8');
    expect(source).not.toContain('Worker');
    expect(source).not.toContain('tools-client');
  });

  it('keeps the upload island free of workers, engines and configuration', () => {
    const island = readFileSync(join(webRoot, 'islands/UploadTool.tsx'), 'utf8');
    expect(island).not.toContain('new Worker(');
    expect(island).not.toContain('@misterpdf/tools-client');
    expect(island).not.toContain("from '@misterpdf/config'");
    // FR-200's disclosure is the upload intake's, and UI-09's claim must not appear with it.
    expect(island).toContain('UploadIntake');
    expect(island).not.toContain('FileIntake');
  });
});

describe('FR-501: the engine loads on interaction', () => {
  /** The per-tool files, by the naming convention. A missing one fails as a read error. */
  const filesFor = (id: string): { readonly island: string; readonly worker: string } => ({
    island: `islands/${id
      .split('-')
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join('')}Tool.tsx`,
    worker: `workers/${id}.worker.ts`,
  });

  it.each(clientTools)('$id has an island and a worker where the convention says', ({ id }) => {
    const { island, worker } = filesFor(id);
    expect(readFileSync(join(webRoot, island), 'utf8').length).toBeGreaterThan(0);
    expect(readFileSync(join(webRoot, worker), 'utf8').length).toBeGreaterThan(0);
  });

  it.each(clientTools)('$id keeps the engine out of the page bundle', ({ id }) => {
    const source = readFileSync(join(webRoot, filesFor(id).island), 'utf8');
    expect(source).not.toContain("from 'pdf-lib'");
    // A value import of the tools package. `import type` is permitted and erased; anything
    // else pulls the engine into the page's own chunk.
    for (const match of source.matchAll(/^import\s+(type\s+)?.*from '@misterpdf\/tools-client'/gm)) {
      expect(match[1], `${id} imports values from tools-client`).toBeDefined();
    }
  });

  it.each(clientTools)('$id reaches the engine only through its worker entry point', ({ id }) => {
    const source = readFileSync(join(webRoot, filesFor(id).worker), 'utf8');
    expect(source).toContain("from '@misterpdf/tools-client'");
    expect(source).toContain('serveToolModule');
  });

  it.each(clientTools)('$id constructs its worker from a module URL', ({ id }) => {
    // What makes the bundler emit the worker as its own chunk.
    const source = readFileSync(join(webRoot, filesFor(id).island), 'utf8');
    expect(source).toContain('new Worker(new URL(');
    expect(source).toContain("type: 'module'");
  });

  it.each(clientTools)('$id mounts a worker that serves the tool it names', ({ id }) => {
    // An island pointing at the wrong worker would compile, build and silently run the other
    // tool. Two tools is where that becomes possible for the first time.
    const { island, worker } = filesFor(id);
    expect(readFileSync(join(webRoot, island), 'utf8')).toContain(`../workers/${id}.worker.ts`);
    expect(readFileSync(join(webRoot, worker), 'utf8')).toContain(
      'self as unknown as WorkerSelfPort',
    );
  });

  /**
   * INV-4, and a bug that would only appear in a browser.
   *
   * `packages/config` reads the environment, and a browser bundle has only the `PUBLIC_`
   * prefixed part of it — so an island importing the config module would compile, build, and
   * then fail at runtime on a visitor's phone. The route reads the configuration at build
   * time and passes the numbers in as props.
   */
  it.each(clientTools)('$id does not read configuration from client code', ({ id }) => {
    expect(readFileSync(join(webRoot, filesFor(id).island), 'utf8')).not.toContain(
      "from '@misterpdf/config'",
    );
  });
});

describe('route content', () => {
  it('states the privacy claim in the pre-rendered document', () => {
    // UI-09 asks for a persistent indicator, and FR-100 is the product's differentiator. Both
    // are worth least if they appear only once processing has started.
    const source = sourceOf(GENERATED_PAGE);
    expect(source).toContain('intake.no-upload-notice');
    expect(en['intake.no-upload-notice' as StringId].length).toBeGreaterThan(20);
  });

  it('states the claim that is true for the tier, and not the other one', () => {
    // Found by putting a server-tier entry through the generated route: the footer rendered
    // "Your files are not uploaded" on a page for a conversion that uploads. UI-09 says the
    // indicator must not appear where it would be false, and FR-200 requires the disclosure
    // the other way round. Which one is true is `tier`, which the registry already carries.
    const source = sourceOf(GENERATED_PAGE);
    expect(source).toContain("tool.tier === 'client'");
    expect(source).toContain('intake.upload-notice');
    expect(en['intake.upload-notice' as StringId].length).toBeGreaterThan(20);
    // The two must not say the same thing, which is the only way this can be got wrong
    // without anybody noticing.
    expect(en['intake.upload-notice' as StringId]).not.toBe(en['intake.no-upload-notice' as StringId]);
  });

  it('keeps `<noscript>` out of everything that hydrates', () => {
    // Found by reading the dev server's log rather than by a failing test: every tool route
    // reported "Expected a DOM node of type p but found ''" from `FileIntake`, which rendered
    // a `<noscript>` wrapping a `<p>`.
    //
    // The markup is correct and the hydration cannot be. With scripting enabled the HTML
    // parser treats a `<noscript>` element's content as raw text, so the pre-rendered
    // document hands the browser one text node where the component's tree puts a `<p>`, and
    // Preact walks into a mismatch it cannot reconcile. Nothing is visibly broken, which is
    // why it survived two tools: the island re-renders over the top of it. What it costs is
    // the guarantee — a hydration mismatch is Preact telling you the document it is adopting
    // is not the document it would have produced, and the next such report is the one that
    // matters.
    //
    // The element is only correct where nothing hydrates it, so the static shell owns it.
    // This asserts the general rule rather than that one component, because the hazard is a
    // property of `<noscript>` and hydration and not of intake.
    expect(hydratedComponents.length).toBeGreaterThan(5);
    for (const path of hydratedComponents) {
      expect(codeOf(readFileSync(path, 'utf8')), path).not.toContain('<noscript');
    }
  });

  it('says why the page cannot be used with scripting off, in the shell', () => {
    // The other half: moving it must not drop it. DC-01's visitor reads a complete document
    // and cannot use the tool, and the sentence explaining that is load-bearing for UI-09 —
    // the reason is the differentiator, not an apology.
    const source = sourceOf(GENERATED_PAGE);
    expect(source).toContain('<noscript>');
    expect(source).toContain('intake.no-script');
    expect(en['intake.no-script' as StringId].length).toBeGreaterThan(20);
  });

  it('gives the index its own words rather than a tool route\'s', () => {
    // It used to take the first registry entry's title and meta description, so Merge PDF's
    // search-result title stood in for the site's and the index competed with the route that
    // owns it. Tolerable for a list of two links, not for a grouped index of forty-one.
    const index = sourceOf('index.astro');
    expect(index).toContain("'site.title'");
    expect(index).toContain("'site.meta-description'");
    expect(index).not.toContain('tool.merge-pdf.title');
    for (const category of TOOL_CATEGORIES) {
      expect(en[`category.${category}.name`]).toBeTypeOf('string');
    }
  });
});

/**
 * DP-02: the privacy policy states, per tool, where the file is processed.
 *
 * The client-side claim is the product's principal differentiator, and it is true for the
 * client tier and false for the server tier. The index made it for the whole site — in its
 * meta description, its summary and its footer — on a page that lists the conversions that
 * upload. So the claim is made per tier, from the registry, and these are the ways it can
 * quietly become imprecise again.
 */
describe('DP-02: where each tool processes a file is stated per tier', () => {
  it('has a statement for the tier of every registered tool', () => {
    // The AI tier has none, because it has no tools. The first AI-tier entry fails here until
    // what it sends (FR-301: extracted text, never the file) is written down.
    for (const tool of TOOL_REGISTRY) expect(TIER_STATEMENTS[tool.tier], tool.id).toBeDefined();
    expect([...TOOL_TIERS].sort()).toEqual(Object.keys(TIER_STATEMENTS).sort());
  });

  it('says different things for the two tiers', () => {
    const { client, server } = TIER_STATEMENTS;
    expect(client).toBeDefined();
    expect(server).toBeDefined();
    if (client === undefined || server === undefined) return;
    for (const key of ['label', 'heading', 'body'] as const) {
      expect(en[client[key]].length, key).toBeGreaterThan(10);
      expect(en[client[key]], key).not.toBe(en[server[key]]);
    }
  });

  it('lists every tool on the handling page, from the registry, and puts the page in the sitemap', () => {
    expect(pageFiles).toContain(`${HANDLING_PATH.slice(1)}.astro`);
    const page = sourceOf('privacy.astro');
    expect(page).toContain('TOOL_REGISTRY');
    expect(page).toContain('TIER_STATEMENTS');
    expect(page).toContain('tool.tier === tier');
    expect(sourceOf('sitemap.xml.ts')).toContain('HANDLING_PATH');
  });

  it('keeps the handling page out of the registry\'s way', () => {
    // Routes are flat at the root (DC-02), so a tool given this slug would be two pages at
    // one address.
    expect(TOOL_REGISTRY.map((tool) => tool.path)).not.toContain(HANDLING_PATH);
    expect(WITHHELD_TOOLS.map((tool) => `/${tool.slug}`)).not.toContain(HANDLING_PATH);
  });

  it('never tells the index that every tool keeps the file on the device', () => {
    const index = sourceOf('index.astro');
    // The route-level notice is true only on a client-tier route; the index lists both tiers.
    expect(index).not.toContain('intake.no-upload-notice');
    expect(index).toContain('TIER_STATEMENTS[tool.tier]');
    expect(index).toContain('HANDLING_PATH');
    // The counts are the registry's, not written into the sentence, and both are stated.
    const counts = {
      clientCount: TOOL_REGISTRY.filter((tool) => tool.tier === 'client').length,
      serverCount: TOOL_REGISTRY.filter((tool) => tool.tier === 'server').length,
    };
    for (const id of ['site.meta-description', 'site.summary'] as const) {
      expect(en[id], id).toContain('{clientCount}');
      expect(en[id], id).toContain('{serverCount}');
      const rendered = renderString(en, id, counts);
      expect(rendered, id).toContain(String(counts.clientCount));
      expect(rendered, id).toContain(String(counts.serverCount));
    }
    expect(index).toContain("'site.meta-description', counts");
    expect(index).toContain("'site.summary', counts");
  });
});
