// MisterPDF lint configuration.
//
// Four of the six architectural invariants are enforced here and fail CI rather than
// being left to review:
//
//   INV-1  packages/tools-client imports nothing from UI, app or server packages.
//          A tool is (buffers, options) => buffers and nothing else.
//   INV-2  packages/engines is the only place that imports an engine library or
//          shells out to a binary.
//   INV-3  Only the job service touches the queue or the database. API routes call
//          services; services call engines.
//   INV-4  All configuration arrives through packages/config. Nothing else reads the
//          environment. (The hardcoded-value half is scripts/check-config.mjs.)
//
// INV-5 is enforced by a registry/route mismatch test and INV-6 by review and tests;
// neither belongs in a lint config.
//
// `any` is banned here too, which is not an invariant but is not negotiable either.

import js from '@eslint/js';
import { config as defineConfig, configs as tsConfigs } from 'typescript-eslint';
import importPlugin from 'eslint-plugin-import';
import globals from 'globals';

/** Every workspace location that participates in the boundary rules. */
const WORKSPACES = [
  'packages/core',
  'packages/config',
  'packages/archive',
  'packages/engines',
  'packages/tools-client',
  'packages/ui',
  'apps/web',
  'apps/api',
];

/** Package name for a workspace directory. */
const packageName = (dir) =>
  dir.startsWith('apps/')
    ? `@misterpdf/${dir.slice('apps/'.length)}`
    : `@misterpdf/${dir.slice('packages/'.length)}`;

/**
 * What each workspace may import from inside this repository. Anything not listed is
 * forbidden. This table is the enforced article; keep the `dependencies` block of each
 * package.json in step with it.
 *
 * INV-1 is the row for packages/tools-client: core only. A tool module takes buffers
 * and options and returns buffers, so it has nothing to say to a UI, app or server
 * package, and the rule below means it cannot acquire the habit.
 */
const ALLOWED = {
  'packages/core': [],
  'packages/config': [],
  // One ZIP packer for both tiers (D-10). A leaf over core, so that the tool tier and the
  // interface tier can each reach it without either reaching the other.
  'packages/archive': ['packages/core'],
  'packages/engines': ['packages/core'],
  'packages/tools-client': ['packages/core', 'packages/archive'],
  'packages/ui': ['packages/core', 'packages/archive'],
  'apps/web': [
    'packages/core',
    'packages/config',
    'packages/tools-client',
    'packages/ui',
  ],
  'apps/api': ['packages/core', 'packages/config', 'packages/engines'],
};

/**
 * INV-2: packages/engines is the only place that imports an engine library or shells
 * out to a binary. Everywhere else names a capability and lets the adapter choose.
 *
 * Two groups, because they fail differently. Shelling out from anywhere but an adapter
 * is a privilege and isolation problem (FR-227). Importing an engine library elsewhere
 * is the substitutability problem DC-10 exists to prevent.
 */
const PROCESS_SPAWN_MODULES = ['child_process', 'node:child_process', 'execa', 'cross-spawn'];

/**
 * Candidates recorded in SRS Appendix C, plus the usual wrappers. The list is not
 * exhaustive and cannot be: it is a tripwire, not the boundary. The boundary is that a
 * package outside packages/engines has no business importing any of this, so a name
 * missing from the list is caught in review and then added to it.
 */
const ENGINE_LIBRARY_MODULES = [
  'puppeteer',
  'puppeteer-core',
  'playwright',
  'playwright-core',
  'tesseract.js',
  'node-tesseract-ocr',
  'node-poppler',
  'libreoffice-convert',
  'ghostscript4js',
  'mupdf',
  'node-qpdf',
  'node-qpdf2',
  'pdf2pic',
  'gm',
];

const ENGINE_ISOLATION_MESSAGE =
  'Only packages/engines may import an engine library or shell out to a binary (INV-2). Call the capability through its adapter.';

/**
 * INV-3: only the job service touches the queue or the database. API routes call
 * services; services call engines.
 *
 * Encoded against the apps/api layout documented in CLAUDE.md: HTTP handlers in
 * `src/routes`, the services they call in `src/services`. Queue and database clients
 * are reachable from `src/services` only, and a route may not reach an engine directly.
 * The narrower reading — that specifically the job service owns the queue — stays with
 * code review, as the invariant itself says.
 */
const DATA_ACCESS_MODULES = [
  'pg',
  'postgres',
  'mysql2',
  'mongodb',
  'ioredis',
  'redis',
  'bullmq',
  'bull',
  'kafkajs',
  'amqplib',
  'drizzle-orm',
  '@prisma/client',
  'knex',
  'sequelize',
  'mongoose',
];

const DATA_ACCESS_MESSAGE =
  'Only the job service touches the queue or the database (INV-3). Routes call services; services call engines.';

/**
 * INV-1: a tool is `(buffers, options) => buffers` and nothing else.
 *
 * The type half of this lives in `packages/core/src/tool`: `PlainOptions` rejects any
 * options carrying a DOM object or a callback, so a tool cannot be *handed* one. This is
 * the other half — a tool that never names a DOM type in its signature can still reach for
 * a global in its body, and no type can see that.
 *
 * Three groups, each closing a different requirement.
 *
 *   - The DOM and the document: a tool does not render (INV-1, MNT-01). Today the project
 *     compiles with `lib: ES2022`, so most of these are not declared names anyway; the rule
 *     is what keeps that true on the day `apps/web` needs the DOM library, because `lib` is
 *     set once for the whole tree and tools would inherit it.
 *   - The network: a client tool transmits no file content, which is FR-100 and the
 *     product's privacy claim, not a preference. `fetch` in a tool module is the single
 *     most direct way to break INV-6.
 *   - Storage and messaging: no file content reaches disk (INV-6, CON-08), and progress is
 *     reported through `ctx.onProgress` alone. A tool that posts its own messages is a tool
 *     that has acquired a second channel to the main thread, which is exactly what the
 *     contract exists to prevent.
 *
 * `self` and `postMessage` are banned even though tool modules run inside a worker: the
 * worker's own plumbing is `serveToolModule` in `packages/core`, which receives the port as
 * an argument. A tool reaching for the global scope is a tool talking past its bridge.
 */
const TOOL_FORBIDDEN_GLOBALS = [
  // The DOM, and anything that renders.
  'window',
  'document',
  'parent',
  'top',
  'frames',
  'location',
  'history',
  'navigator',
  'screen',
  'alert',
  'confirm',
  'prompt',
  'Image',
  'DOMParser',
  'requestAnimationFrame',
  // The network (FR-100, INV-6).
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'RTCPeerConnection',
  'sendBeacon',
  // Storage and caches (CON-08, INV-6).
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'cookieStore',
  // Channels out of the tool other than its return value and ctx.onProgress.
  'self',
  'postMessage',
  'importScripts',
  'BroadcastChannel',
  'SharedWorker',
  'Worker',
];

const TOOL_GLOBAL_MESSAGE =
  'A tool is (buffers, options) => buffers (INV-1). It does not render, fetch, store or post: everything it receives arrives in its arguments, and the only channel out is its return value or ctx.onProgress.';

/**
 * Every failure resolves to a kind in the taxonomy. A tool does not define an error type
 * and does not write an error message — it picks a kind.
 *
 * `ToolErrorException` is the one throwable form, and its `message` is the stable API code
 * and nothing else, because a free-form message is where a file name ends up in a stack
 * trace or an uncaught-exception log (SEC-11, INV-6).
 *
 * A tripwire, not the boundary. It cannot see inside a WASM module or a dependency, which
 * is why the worker bridge closes the taxonomy at runtime as well — `classify` in
 * `packages/core/src/tool/worker.ts`, proved by `bridge.test.ts`. Between them, nothing
 * unclassified reaches a user.
 */
const TOOL_THROW_RESTRICTIONS = [
  {
    selector:
      'ThrowStatement > :not(NewExpression):not(CallExpression[callee.name="throwToolError"])',
    message:
      'Throw a kind from the taxonomy: `new ToolErrorException(createError(...))`, or call `throwToolError` (packages/core/src/errors). A tool picks a kind; it does not write a message.',
  },
  {
    selector: 'ThrowStatement > NewExpression[callee.name!="ToolErrorException"]',
    message:
      'Throw a kind from the taxonomy: `new ToolErrorException(createError(...))`. Every failure anywhere resolves to one of the fixed kinds.',
  },
];

/** INV-4: reading the environment anywhere but packages/config. */
const ENV_ACCESS_MESSAGE =
  'Read configuration from @misterpdf/config, which validates it once. Only packages/config may touch the environment (INV-4).';

/**
 * UI-11 and MNT-04: user-facing strings live in the catalogue, keyed by identifier.
 *
 * Urdu has to be addable without a code change, which only holds if the catalogue is the
 * single place text lives. So a component takes a `StringId`, never a sentence.
 *
 * The rule looks for sentence-shaped literals: initial capital, at least one space, and
 * long enough not to be an identifier or a format name. That is a tripwire rather than
 * the boundary — it will not catch a two-word button label, and it is not supposed to
 * replace noticing one in review. What it does catch is the common case, which is prose
 * written inline because reaching for the catalogue felt like a detour.
 */
const PROSE_LITERAL_RESTRICTIONS = [
  {
    selector: 'Literal[value=/\\s/][value=/^[A-Z][^\\n]{19,}$/]',
    message:
      'User-facing text belongs in packages/core/src/strings, keyed by identifier (UI-11). Take a StringId instead of a sentence.',
  },
  {
    selector: 'TemplateElement[value.raw=/\\s/][value.raw=/^[A-Z][^\\n]{19,}$/]',
    message:
      'User-facing text belongs in packages/core/src/strings, keyed by identifier (UI-11). Take a StringId instead of a sentence.',
  },
  {
    selector: 'JSXText[value=/[^\\s]/]',
    message:
      'User-facing text belongs in packages/core/src/strings, keyed by identifier (UI-11). Render a StringId.',
  },
];

/** INV-4 syntax restrictions, restated wherever `no-restricted-syntax` is set. */
const ENV_SYNTAX_RESTRICTIONS = [
  {
    selector: 'MemberExpression[object.type="MetaProperty"][property.name="env"]',
    message: ENV_ACCESS_MESSAGE,
  },
  {
    selector: 'MemberExpression[object.object.type="MetaProperty"][object.property.name="env"]',
    message: ENV_ACCESS_MESSAGE,
  },
];

/**
 * ESLint replaces a rule's options wholesale when a later config block names the same
 * rule, rather than merging them. Every override that sets `no-restricted-imports`
 * therefore has to restate the entire pattern set, so the runtime half is built here
 * and spliced into each one.
 *
 * @param {{allowEngineLibraries: boolean, allowDataAccess: boolean, banEngineAdapters?: boolean}} options
 * @returns {{group: string[], message: string}[]}
 */
function restrictedRuntimePatterns({
  allowEngineLibraries,
  allowDataAccess,
  banEngineAdapters = false,
}) {
  /** @type {{group: string[], message: string}[]} */
  const patterns = [];

  if (!allowEngineLibraries) {
    patterns.push({
      group: [...PROCESS_SPAWN_MODULES, ...ENGINE_LIBRARY_MODULES].flatMap((m) => [m, `${m}/*`]),
      message: ENGINE_ISOLATION_MESSAGE,
    });
  }

  if (!allowDataAccess) {
    patterns.push({
      group: DATA_ACCESS_MODULES.flatMap((m) => [m, `${m}/*`]),
      message: DATA_ACCESS_MESSAGE,
    });
  }

  if (banEngineAdapters) {
    patterns.push({
      group: ['@misterpdf/engines', '@misterpdf/engines/*'],
      message:
        'An API route may not call an engine directly (INV-3). Call a service in apps/api/src/services, which calls the engine.',
    });
  }

  return patterns;
}

/** Zones for import/no-restricted-paths: one per forbidden (target, from) pair. */
const boundaryZones = WORKSPACES.flatMap((target) =>
  WORKSPACES.filter(
    (from) => from !== target && !(ALLOWED[target] ?? []).includes(from),
  ).map((from) => ({
    target: `./${target}`,
    from: `./${from}`,
    message: `${packageName(target)} may not import ${packageName(from)}. Allowed: ${
      (ALLOWED[target] ?? []).map(packageName).join(', ') || 'no internal package'
    }.`,
  })),
);

/**
 * Per-workspace override banning the workspace specifiers it may not import, plus the
 * engine libraries and data clients it may not reach.
 *
 * Belt and braces with `import/no-restricted-paths` above, because the two catch
 * different mistakes: that rule catches a relative path climbing out of a package,
 * this one catches a bare specifier.
 */
const boundarySpecifierOverrides = WORKSPACES.map((target) => {
  const forbidden = WORKSPACES.filter(
    (from) => from !== target && !(ALLOWED[target] ?? []).includes(from),
  );
  return {
    files: [`${target}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbidden.map((from) => ({
              group: [packageName(from), `${packageName(from)}/*`],
              message: `${packageName(target)} may not import ${packageName(from)}. Allowed: ${
                (ALLOWED[target] ?? []).map(packageName).join(', ') || 'no internal package'
              }.`,
            })),
            ...restrictedRuntimePatterns({
              allowEngineLibraries: target === 'packages/engines',
              allowDataAccess: false,
            }),
          ],
        },
      ],
    },
  };
});

/**
 * The layering inside apps/api (INV-3). These come after the per-workspace overrides
 * and restate the rule in full, so the more specific block wins for the files it names.
 */
const apiLayeringOverrides = [
  {
    files: ['apps/api/src/routes/**/*.{ts,tsx,mts,cts,js,mjs,cjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: restrictedRuntimePatterns({
            allowEngineLibraries: false,
            allowDataAccess: false,
            banEngineAdapters: true,
          }),
        },
      ],
    },
  },
  {
    files: ['apps/api/src/services/**/*.{ts,tsx,mts,cts,js,mjs,cjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: restrictedRuntimePatterns({
            allowEngineLibraries: false,
            allowDataAccess: true,
          }),
        },
      ],
    },
  },
];

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      // OI-03 spike: gitignored, throwaway, and partly vendored third-party code.
      // Goes when spike/ does.
      'spike/**',
      '**/dist/**',
      '**/build/**',
      '**/.next/**',
      '**/out/**',
      '**/coverage/**',
      '**/*.d.ts',
    ],
  },

  js.configs.recommended,
  ...tsConfigs.recommended,
  importPlugin.flatConfigs.recommended,
  importPlugin.flatConfigs.typescript,

  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.es2023 },
    },
    settings: {
      'import/resolver': {
        typescript: { alwaysTryTypes: true, project: ['./tsconfig.json'] },
        node: { extensions: ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'] },
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-expect-error': 'allow-with-description', 'ts-ignore': true, 'ts-nocheck': true },
      ],

      // Dependency direction (INV-1 among others).
      'import/no-restricted-paths': ['error', { zones: boundaryZones }],
      'import/no-cycle': ['error', { maxDepth: Infinity, ignoreExternal: true }],
      'import/no-extraneous-dependencies': [
        'error',
        {
          devDependencies: [
            '**/*.test.ts',
            '**/*.spec.ts',
            // Test-only infrastructure: the shared harness and the generated INV-1/INV-6
            // proof blocks (D-12, D-13). Not `*.test.ts` files themselves, but imported by
            // nothing else, so the test runner is a devDependency to them too. Keeping them
            // out of this list would mean declaring vitest as a runtime dependency of a
            // package that ships to a browser.
            '**/src/testing/**',
            'scripts/**',
            '*.config.*',
          ],
        },
      ],
      'import/no-self-import': 'error',
      // `noUselessIndex` is off: `./errors/index.js` is deliberate. Imports carry
      // explicit file extensions so they resolve under real ESM as well as under a
      // bundler, and an explicit index is part of that convention, not a redundancy.
      'import/no-useless-path-segments': ['error', { noUselessIndex: false }],

      // INV-4.
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: ENV_ACCESS_MESSAGE },
      ],
      'no-restricted-syntax': ['error', ...ENV_SYNTAX_RESTRICTIONS],

      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },

  ...boundarySpecifierOverrides,
  ...apiLayeringOverrides,

  // UI-11: no inline user-facing text outside the catalogue. The catalogue itself is
  // where the sentences live, and tests quote them to assert what users read.
  {
    files: ['apps/**/*.{ts,tsx,mts,cts}', 'packages/**/*.{ts,tsx,mts,cts}'],
    ignores: [
      'packages/core/src/strings/**',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.spec.tsx',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...ENV_SYNTAX_RESTRICTIONS, ...PROSE_LITERAL_RESTRICTIONS],
    },
  },

  // packages/config is the one place the environment is read (INV-4).
  {
    files: ['packages/config/**/*.{ts,tsx,mts,cts}'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
    },
  },

  // Server tier runs on Node.
  {
    files: ['apps/api/**/*.{ts,tsx,mts,cts}', 'packages/engines/**/*.{ts,tsx,mts,cts}'],
    languageOptions: { globals: { ...globals.node } },
  },

  // Browser tier. tools-client additionally runs inside a worker (DC-06, PR-12), and
  // has no DOM to reach for: a tool is (buffers, options) => buffers (INV-1).
  {
    files: [
      'apps/web/**/*.{ts,tsx,mts,cts}',
      'packages/ui/**/*.{ts,tsx,mts,cts}',
      'packages/archive/**/*.{ts,tsx,mts,cts}',
    ],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['packages/tools-client/**/*.{ts,tsx,mts,cts}'],
    languageOptions: { globals: { ...globals.worker } },
    rules: {
      // INV-1, the body half. The type half is `PlainOptions` in packages/core/src/tool.
      'no-restricted-globals': [
        'error',
        ...TOOL_FORBIDDEN_GLOBALS.map((name) => ({ name, message: TOOL_GLOBAL_MESSAGE })),
      ],
      // ESLint replaces rule options rather than merging them, so this restates the
      // environment and prose sets as well. Dropping either here would switch INV-4 and
      // UI-11 off for every tool module, silently.
      'no-restricted-syntax': [
        'error',
        ...ENV_SYNTAX_RESTRICTIONS,
        ...PROSE_LITERAL_RESTRICTIONS,
        ...TOOL_THROW_RESTRICTIONS,
      ],
    },
  },

  // A workspace's own build configuration: Node globals, because a bundler loads this file
  // in Node before anything the app itself runs. `*.config.*` in the block below only
  // matches the repository root, and apps/web/astro.config.mjs is not at the root.
  //
  // Globals only. The invariant rules stay on, deliberately: a config file can import an
  // engine library or a database client as easily as any other file can, and switching them
  // off here would be a hole in INV-2 and INV-3 shaped exactly like a build script.
  {
    files: [
      'apps/*/*.config.{js,mjs,cjs,ts,mts}',
      'packages/*/*.config.{js,mjs,cjs,ts,mts}',
    ],
    languageOptions: { globals: { ...globals.node } },
  },

  // Build and check scripts: Node, console output is their output, and they run before
  // install so they are deliberately outside the config package's remit.
  {
    files: [
      'scripts/**/*.{js,mjs,cjs,ts,mts,cts}',
      '*.config.{js,mjs,cjs,ts,mts}',
      'eslint.config.mjs',
    ],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-console': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
      'no-restricted-imports': 'off',
      'import/no-extraneous-dependencies': 'off',
    },
  },
);
