// MisterPDF lint configuration.
//
// Three things here are load-bearing and fail CI rather than being documented:
//
//   1. Dependency direction (INV-2, INV-5). packages/core and packages/config import
//      nothing internal; tools-client, ui and engines may import only core; apps/* may
//      import any package. Enforced twice over, because the two mechanisms catch
//      different mistakes: import/no-restricted-paths catches a relative path that
//      climbs out of a package, no-restricted-imports catches a workspace specifier.
//   2. `any` is banned outright.
//   3. Only packages/config reads the environment (INV-4).

import js from '@eslint/js';
import { config as defineConfig, configs as tsConfigs } from 'typescript-eslint';
import importPlugin from 'eslint-plugin-import';
import globals from 'globals';

/** Every workspace location that participates in the boundary rules. */
const WORKSPACES = [
  'packages/core',
  'packages/config',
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
 * What each workspace is permitted to import from inside this repository.
 * Anything not listed is forbidden. Keep this table and the dependency blocks
 * in each package.json in step — the table is what is actually enforced.
 */
const ALLOWED = {
  'packages/core': [],
  'packages/config': [],
  'packages/engines': ['packages/core'],
  'packages/tools-client': ['packages/core'],
  'packages/ui': ['packages/core'],
  'apps/web': ['packages/core', 'packages/config', 'packages/tools-client', 'packages/ui'],
  'apps/api': ['packages/core', 'packages/config', 'packages/engines'],
};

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

/** Per-workspace override banning the workspace specifiers it may not import. */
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
          patterns: forbidden.map((from) => ({
            group: [packageName(from), `${packageName(from)}/*`],
            message: `${packageName(target)} may not import ${packageName(from)}. Allowed: ${
              (ALLOWED[target] ?? []).map(packageName).join(', ') || 'no internal package'
            }.`,
          })),
        },
      ],
    },
  };
});

/** Reading the environment anywhere but packages/config (INV-4). */
const ENV_ACCESS_MESSAGE =
  'Read configuration from @misterpdf/config, which validates it once. Only packages/config may touch the environment (INV-4).';

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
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
      // 2. `any` is banned.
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

      // 1. Dependency direction.
      'import/no-restricted-paths': ['error', { zones: boundaryZones }],
      'import/no-cycle': ['error', { maxDepth: Infinity, ignoreExternal: true }],
      'import/no-extraneous-dependencies': [
        'error',
        { devDependencies: ['**/*.test.ts', '**/*.spec.ts', 'scripts/**', '*.config.*' ] },
      ],
      'import/no-self-import': 'error',
      'import/no-useless-path-segments': ['error', { noUselessIndex: true }],

      // 3. Environment access.
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: ENV_ACCESS_MESSAGE },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'MemberExpression[object.type="MetaProperty"][property.name="env"]',
          message: ENV_ACCESS_MESSAGE,
        },
        {
          selector:
            'MemberExpression[object.object.type="MetaProperty"][object.property.name="env"]',
          message: ENV_ACCESS_MESSAGE,
        },
      ],

      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },

  ...boundarySpecifierOverrides,

  // packages/config is the one place the environment is read.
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

  // Browser tier.
  {
    files: [
      'apps/web/**/*.{ts,tsx,mts,cts}',
      'packages/tools-client/**/*.{ts,tsx,mts,cts}',
      'packages/ui/**/*.{ts,tsx,mts,cts}',
    ],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
  },

  // Build and check scripts: Node, console output is their output, and they are
  // deliberately outside the config package's remit because they run before install.
  {
    files: ['scripts/**/*.{js,mjs,cjs,ts,mts,cts}', '*.config.{js,mjs,cjs,ts,mts}', 'eslint.config.mjs'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-console': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
      'import/no-extraneous-dependencies': 'off',
    },
  },
);
