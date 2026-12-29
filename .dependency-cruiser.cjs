/**
 * MisterPDF dependency rules — INV-1, INV-2, INV-3.
 *
 * A second, independent statement of three architectural invariants that `eslint.config.mjs`
 * already enforces. That redundancy is the point rather than an oversight, and it is worth
 * saying why before anybody deletes one of them as duplication.
 *
 * ## What this catches that ESLint does not
 *
 * ESLint reasons about one file at a time. It sees the specifier a file writes and decides
 * whether that file may write it. dependency-cruiser builds the whole graph first, which
 * buys three things the per-file rules cannot have:
 *
 *   - **Transitive reach.** A tool importing `packages/core` is allowed. A tool importing a
 *     module that imports `packages/ui` is not, and no per-file rule can see it. INV-1's
 *     promise is about what a tool can *reach*, not about what it literally writes, and
 *     this is the only check that states it that way.
 *   - **Rules that cannot be switched off locally.** ESLint's `no-restricted-imports`
 *     replaces its options wholesale when a later block names the same rule, so an override
 *     that forgets to splice the invariant patterns back in disables them silently for the
 *     files it matches. `eslint.config.mjs` says so at length and has a helper for it. These
 *     rules have no per-file override mechanism at all.
 *   - **Orphans and cycles across the workspace**, which are a different question from
 *     whether any one import is permitted.
 *
 * ## What it does not replace
 *
 * The ESLint rules stay. They run on every editor keystroke, they point at the line, and
 * they carry the per-file restrictions — a tool's forbidden globals, the throw form, the
 * prose literals — that have nothing to do with the dependency graph. Two tools, two
 * failure modes, and an invariant worth having is worth stating twice.
 *
 * ## What it does not see: .astro files
 *
 * dependency-cruiser parses JavaScript and TypeScript, not Astro components, so the route
 * templates in `apps/web/src/pages` are absent from the graph — and so are the island mounts
 * in `apps/web/src/islands/mounts`, one per client tool, which is where the imports now are.
 * The ESLint boundary rules do not cover them either; their `files` globs are `.ts`/`.tsx`.
 *
 * What covers them is `astro check` inside `make typecheck`, which type-checks the
 * frontmatter, and the registry/route test (INV-5). That is weaker than the graph rules and
 * it is worth knowing which way: a template importing something it should not would compile
 * and pass.
 *
 * D-15 was expected to close that gap by moving the island mounting into a `.ts` registry.
 * It widened it instead, because Astro resolves a `client:*` directive from the imports of
 * the template carrying it: a component from a TypeScript table fails the build with
 * `NoMatchingImport`, so the directive has to sit beside its own import, in an `.astro` file,
 * one per tool. The trade was taken deliberately — a per-tool file nothing lints, in exchange
 * for shared route code that names no tool at all — and `routes.test.ts` is what checks the
 * mounts in its place.
 *
 * ## Keeping this in step with the lint config
 *
 * `ALLOWED` at the top of `eslint.config.mjs` is the readable statement of the dependency
 * table; the rules below are the same table written as forbidden pairs, which is what this
 * tool's grammar takes. `boundaries.test.ts` beside it asserts the two agree, so a package
 * added to one and not the other fails rather than drifting.
 */

/**
 * A pattern matching an npm package by name, however it reached the graph.
 *
 * Two forms, and a rule that names only one of them is a rule that passes by accident.
 * A package that resolves appears at its path on disk — under pnpm that is
 * `node_modules/.pnpm/pg@8.11.0/node_modules/pg/index.js` — and one that does not resolve
 * appears as the bare specifier the import wrote. These rules have to fire on both: the
 * installed case is the violation that ships, and the uninstalled case is the violation
 * somebody is in the middle of writing.
 *
 * `(/|$)` after the name is what stops `preact` matching `preact-render-to-string`.
 *
 * @param {string} names A regex alternation of package names.
 * @returns {string} A regex source string.
 */
const NPM = (names) => `(^|/node_modules/)(${names})(/|$)`;

/**
 * Libraries whose job is starting a program. Banned with `child_process` itself, in both
 * INV-2 rules and in `eslint.config.mjs`. A tripwire, as the engine-library list is.
 */
const SPAWNING_LIBRARIES =
  'execa|cross-spawn|shelljs|zx|node-pty|tinyexec|nano-spawn|@npmcli/promise-spawn';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    // ---------------------------------------------------------------------------------
    // INV-1 — a tool is (buffers, options) => buffers.
    // ---------------------------------------------------------------------------------
    {
      name: 'inv-1-tool-reaches-only-core',
      severity: 'error',
      comment:
        'INV-1: a tool is (buffers, options) => buffers. packages/tools-client may reach ' +
        '@misterpdf/core and @misterpdf/archive, and nothing else internal — not through a ' +
        'direct import and not through a chain of them. A tool that can reach a UI package ' +
        'is a tool that cannot move to the server tier (FR-601) without being rewritten.',
      from: { path: '^packages/tools-client/src' },
      to: {
        path: '^(packages/(ui|config|engines)|apps)/',
        // The whole value of building the graph: a chain of permitted imports ending
        // somewhere forbidden is still forbidden.
        reachable: true,
      },
    },
    {
      name: 'inv-1-tool-does-not-render',
      severity: 'error',
      comment:
        'INV-1: a tool does not render. A rendering library in packages/tools-client means ' +
        'the tool has an opinion about what a screen is, which is exactly what makes it ' +
        'unmovable to the worker, the server equivalent and the programmatic interface.',
      from: { path: '^packages/tools-client/src' },
      to: { path: NPM('preact|react|react-dom|astro') },
    },
    {
      name: 'inv-1-archive-stays-a-leaf',
      severity: 'error',
      comment:
        'The bound on INV-1\u2019s one widening. packages/archive is reachable from a tool ' +
        'because split and result delivery both had to pack a ZIP and are forbidden from ' +
        'importing each other (D-10). It is only acceptable while its own allowance is ' +
        'core alone: the closure of what a tool can reach has to stay the contract plus a ' +
        'compression library.',
      from: { path: '^packages/archive/src' },
      to: { path: '^(packages/(ui|config|engines|tools-client)|apps)/' },
    },

    // ---------------------------------------------------------------------------------
    // INV-2 — engines are reached only through packages/engines.
    // ---------------------------------------------------------------------------------
    {
      name: 'inv-2-no-spawning-outside-engines',
      severity: 'error',
      comment:
        'INV-2: packages/engines is the only place that shells out to a binary. Conversion ' +
        'jobs run in an isolated process with no network egress and reduced privileges ' +
        '(SEC-02, FR-227), because PDF parsers process untrusted input and have a documented ' +
        'history of memory-safety vulnerabilities. That isolation is only enforceable if ' +
        'every spawn goes through one place.',
      from: { pathNot: '^packages/engines/' },
      to: {
        path: `^(child_process|node:child_process)$|${NPM(SPAWNING_LIBRARIES)}`,
      },
    },
    {
      name: 'inv-2-one-spawn-site',
      severity: 'error',
      comment:
        'INV-2, narrowed: inside packages/engines, src/process/run.ts is the only module that ' +
        'starts a program. It is where every spawn gets its deadline, its own process group, ' +
        'an environment with no inherited secrets and bounded diagnostics (FR-223, FR-227, ' +
        'SEC-02). An adapter that spawned for itself would skip all four.',
      from: { path: '^packages/engines/', pathNot: '^packages/engines/src/process/run\\.ts$' },
      to: {
        path: `^(child_process|node:child_process)$|${NPM(SPAWNING_LIBRARIES)}`,
      },
    },
    {
      name: 'inv-2-adapters-start-through-a-launcher',
      severity: 'error',
      comment:
        'FR-227, SEC-02: an adapter starts its program through the Launcher it was given and ' +
        'never through run.ts itself, so where the program runs - a container of its own, on ' +
        'a server - is decided by whoever constructs the adapter and cannot be bypassed by ' +
        'the adapter. Types from run.ts are fine; a value is a way to start a process.',
      from: {
        path: '^packages/engines/src/(chromium|libreoffice|qpdf|tesseract)/',
        pathNot: '\\.test\\.ts$',
      },
      to: {
        path: '^packages/engines/src/process/(run|host)\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'inv-2-host-launcher-only-in-tests',
      severity: 'error',
      comment:
        'FR-227: process/host.ts starts a program on the host with no isolation at all. It ' +
        'exists so the suites can run the real adapters against programs installed on the ' +
        'machine running them. Production code has no route to it - the package entry point ' +
        'does not export it, and only test files and src/testing may reach it - so a server ' +
        'can only be handed a ContainerLauncher.',
      from: { pathNot: '(\\.test\\.ts$|^packages/engines/src/testing/)' },
      to: { path: '^packages/engines/src/process/host\\.ts$', reachable: true },
    },
    {
      name: 'inv-2-capabilities-name-no-engine',
      severity: 'error',
      comment:
        'DC-10, MNT-03: the capability interfaces describe what is done, in domain terms, and ' +
        'reach no adapter and no process. Calling code depends on them; if they could reach a ' +
        'program, so could every caller, and substituting the program would touch the caller.',
      from: { path: '^packages/engines/src/(capabilities|inspection)/' },
      to: {
        path: '^packages/engines/src/(process|fakes|chromium|libreoffice|qpdf|tesseract)/',
        reachable: true,
      },
    },
    {
      name: 'inv-2-fakes-start-nothing',
      severity: 'error',
      comment:
        'The fake adapters exist so that code calling an engine can be tested on a machine with ' +
        'no engine installed. A fake that can reach src/process, or a real adapter, can start ' +
        'a program, and is then neither a fake nor safe to run anywhere.',
      from: { path: '^packages/engines/src/fakes/' },
      to: {
        path: '^packages/engines/src/(process|chromium|libreoffice|qpdf|sandbox|tesseract)/',
        reachable: true,
      },
    },
    {
      name: 'inv-2-no-engine-libraries-outside-engines',
      severity: 'error',
      comment:
        'INV-2: packages/engines is the only place that imports an engine library. Calling ' +
        'code names a capability and never a component, so an engine whose licence position ' +
        'changes (CON-03, OI-01) is an adapter change rather than a rewrite. The list is a ' +
        'tripwire and not the boundary \u2014 a name missing from it is caught in review and ' +
        'then added, here and in eslint.config.mjs.',
      from: { pathNot: '^packages/engines/' },
      to: {
        path: NPM(
          'puppeteer|puppeteer-core|playwright|playwright-core|tesseract\\.js|' +
            'node-tesseract-ocr|node-poppler|libreoffice-convert|ghostscript4js|mupdf|' +
            'node-qpdf|node-qpdf2|pdf2pic|gm',
        ),
      },
    },

    {
      name: 'inv-2-client-engine-boundary',
      severity: 'error',
      comment:
        'INV-2 in the browser tier. The PDF structure engine Protect and Unlock need for ' +
        'AES-256 (FR-116, FR-117) runs in the worker, so it cannot sit in packages/engines, ' +
        'which spawns processes. Its one boundary is packages/tools-client/src/engines: tools ' +
        'call encryptDocument and decryptDocument there and never name the engine, so ' +
        'replacing it is a change to that folder alone. The test harness for it is the only ' +
        'other module allowed to load it.',
      from: { pathNot: '^packages/tools-client/src/(engines|testing/engines)/' },
      to: { path: NPM('@jspawn/qpdf-wasm') },
    },

    // ---------------------------------------------------------------------------------
    // INV-3 — routes call services; services call engines.
    // ---------------------------------------------------------------------------------
    {
      name: 'inv-3-no-data-access-outside-services',
      severity: 'error',
      comment:
        'INV-3: only the job service touches the queue or the database. An HTTP handler ' +
        'validates, authorizes and delegates \u2014 it does not open a connection or enqueue a ' +
        'job. Reachability matters here: a route that calls a helper that opens a connection ' +
        'has opened one (FR-222, FR-227, DC-07).',
      from: { pathNot: '^apps/api/src/services/' },
      to: {
        path: NPM(
          'pg|postgres|mysql2|mongodb|ioredis|redis|bullmq|bull|kafkajs|amqplib|' +
            'drizzle-orm|@prisma/client|knex|sequelize|mongoose|better-sqlite3|sqlite3',
        ),
      },
    },
    {
      name: 'inv-3-sqlite-only-in-services',
      severity: 'error',
      comment:
        "INV-3: Node's own SQLite binding is the job store (FR-222), and a data client like " +
        'any other. It is a core module, so the package-name rule above cannot see it.',
      from: { pathNot: '^apps/api/src/services/' },
      to: { path: '^(node:)?sqlite$' },
    },
    {
      name: 'inv-3-routes-do-not-call-engines',
      severity: 'error',
      comment:
        'INV-3: an API route may not call an engine, directly or through anything but a ' +
        'service. Routes call services; services call engines.',
      from: { path: '^apps/api/src/routes/' },
      to: { path: '^packages/engines/', reachable: true },
    },

    // ---------------------------------------------------------------------------------
    // INV-4 — one typed config module.
    // ---------------------------------------------------------------------------------
    {
      name: 'inv-4-config-stays-a-leaf',
      severity: 'error',
      comment:
        'INV-4: packages/config reads the environment, validates it, and exports one typed ' +
        'object. It is a leaf so that everything can depend on it without a cycle, which is ' +
        'what lets it be the only reader.',
      from: { path: '^packages/config/src' },
      to: { path: '^(packages/(?!config)|apps/)' },
    },

    // ---------------------------------------------------------------------------------
    // The rest of the dependency table.
    // ---------------------------------------------------------------------------------
    {
      name: 'core-stays-a-leaf',
      severity: 'error',
      comment:
        'packages/core imports no other internal package, which is what lets every other ' +
        'package depend on it without a cycle. It is the contract every tier speaks.',
      from: { path: '^packages/core/src' },
      to: { path: '^(packages/(?!core)|apps/)' },
    },
    {
      name: 'ui-reaches-core-and-archive-only',
      severity: 'error',
      comment:
        'packages/ui renders. It knows the contract and the ZIP packer, and nothing about ' +
        'tools, engines, configuration or what a bundle is.',
      from: { path: '^packages/ui/src' },
      to: { path: '^(packages/(tools-client|config|engines)|apps)/' },
    },
    {
      name: 'engines-reach-core-only',
      severity: 'error',
      comment: 'packages/engines adapts engines behind the contract (DC-10, MNT-03).',
      from: { path: '^packages/engines/src' },
      to: { path: '^(packages/(ui|tools-client|config|archive)|apps)/' },
    },
    {
      name: 'web-tier-reaches-no-server-package',
      severity: 'error',
      comment:
        'apps/web may reach core, config, tools-client and ui. Not packages/engines, whose ' +
        'adapters spawn binaries and are server-side (INV-2), and not packages/archive ' +
        'directly — result delivery is what packs an archive, and a route reaching past ' +
        'it is a route that has started rendering.',
      from: { path: '^apps/web/' },
      to: { path: '^packages/(engines|archive)/' },
    },
    {
      name: 'server-tier-reaches-no-browser-package',
      severity: 'error',
      comment:
        'apps/api may reach core, config and engines. A browser package in the server tier ' +
        'is a server that has opinions about a screen; the server-side equivalent of a ' +
        'client tool (FR-601) is an engine adapter, not an import of the client tool.',
      from: { path: '^apps/api/' },
      to: { path: '^packages/(ui|tools-client|archive)/' },
    },
    {
      name: 'no-package-imports-an-app',
      severity: 'error',
      comment:
        'apps/* are deployables and packages/* are libraries. A library that imports a ' +
        'deployable is a deployable.',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'apps-do-not-import-each-other',
      severity: 'error',
      comment:
        'The web tier and the server tier share packages/core and packages/config, and ' +
        'nothing else. AVL-03 requires 26 of the 41 tools to keep working while the server ' +
        'is down, which is only true while the web tier needs nothing from it at build time.',
      from: { path: '^apps/web/' },
      to: { path: '^apps/api/' },
    },
    {
      name: 'apps-do-not-import-each-other-either-way',
      severity: 'error',
      comment:
        'The other direction of the rule above. The server tier must not reach into the ' +
        'web tier either: DC-07 requires server workers to be stateless and independently ' +
        'deployable, and a shared import is a shared deployment.',
      from: { path: '^apps/api/' },
      to: { path: '^apps/web/' },
    },

    // ---------------------------------------------------------------------------------
    // Graph health.
    // ---------------------------------------------------------------------------------
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        'A cycle makes the dependency direction unenforceable: if core can reach ui, every ' +
        'rule above is decided by which file was looked at first.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-missing-dependencies',
      severity: 'error',
      comment:
        'An import that resolves to nothing. Caught here as well as by the type checker, ' +
        'because a module this tool cannot resolve is a module whose edges are missing from ' +
        'the graph \u2014 and a rule above would then pass by not seeing anything.',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-dev-dependency-in-shipped-code',
      severity: 'error',
      comment:
        'A devDependency reached from code that ships is a devDependency that has to be ' +
        'installed in production. Test files and the test-only harness under src/testing ' +
        'are exempt: nothing but a test imports them.',
      from: {
        path: '^(packages|apps)/',
        pathNot: '(\\.test\\.ts$|\\.spec\\.ts$|/src/testing/|/fixtures\\.ts$)',
      },
      to: { dependencyTypes: ['npm-dev'] },
    },
  ],

  options: {
    // `doNotFollow` rather than `exclude`, and the difference decides whether half the
    // rules below can ever fire. Excluding node_modules drops those modules from the graph
    // entirely, so a rule naming an engine library would silently match nothing for every
    // library that is actually installed. `doNotFollow` keeps the node and does not walk
    // into it, which is what a rule about "does anything import pg" needs.
    doNotFollow: { path: 'node_modules' },
    exclude: {
      path: [
        '(^|/)dist/',
        '(^|/)\\.astro/',
        // The OI-03 spike: gitignored, throwaway, and partly vendored third-party code.
        // Goes when spike/ does, exactly as it is excluded from the lint config.
        '^spike/',
      ],
    },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'types', 'default'],
      extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
    },
    // Workspace packages resolve through node_modules symlinks. Following them to their
    // real path is what makes `^packages/tools-client/src` match an import written as
    // `@misterpdf/tools-client`, which is how every cross-package import is written.
    preserveSymlinks: false,
    reporterOptions: { text: { highlightFocused: true } },
  },
};
