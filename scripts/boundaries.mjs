/**
 * The dependency direction, in one place — INV-1, and the table CLAUDE.md documents.
 *
 * Which workspaces exist, and what each may import from inside this repository. Anything
 * not listed is forbidden.
 *
 * Three things read this and would otherwise each hold a copy:
 *
 *   - `eslint.config.mjs`, which turns it into `import/no-restricted-paths` zones and
 *     `no-restricted-imports` patterns — one rule per forbidden pair, per enforcement
 *     style, because a relative path climbing out of a package and a bare `@misterpdf/*`
 *     specifier are different mistakes.
 *   - `scripts/boundaries.test.ts`, which checks that `.dependency-cruiser.cjs` forbids
 *     every pair this table forbids and none that it permits.
 *   - CLAUDE.md, which documents it in prose. That copy is a copy, and the page says so:
 *     the table there documents what the rules already enforce.
 *
 * Moved out of the lint config when the test started reading it. A test importing a
 * framework's config file drags that file's own types into the type check for no reason,
 * and the table is not really ESLint's — it is the architecture's.
 */

/**
 * Every workspace location that participates in the boundary rules.
 *
 * @type {readonly string[]}
 */
export const WORKSPACES = [
  'packages/core',
  'packages/config',
  'packages/archive',
  'packages/engines',
  'packages/tools-client',
  'packages/ui',
  'apps/web',
  'apps/api',
];

/**
 * What each workspace may import from inside this repository.
 *
 * `packages/core` and `packages/config` are leaves: they import no other internal package,
 * which is what lets every other package depend on them without a cycle.
 *
 * The `packages/tools-client` row is INV-1. A tool module takes buffers and options and
 * returns buffers, so it has nothing to say to a UI, app or server package, and the rules
 * built from this row mean it cannot acquire the habit. `packages/archive` is the one
 * documented widening of "core only": a leaf over core that exists because split and
 * result delivery both had to pack a ZIP and are forbidden from importing each other
 * (D-10). Its own row keeps the closure at the contract plus a compression library.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const ALLOWED = {
  'packages/core': [],
  'packages/config': [],
  'packages/archive': ['packages/core'],
  'packages/engines': ['packages/core'],
  'packages/tools-client': ['packages/core', 'packages/archive'],
  'packages/ui': ['packages/core', 'packages/archive'],
  'apps/web': ['packages/core', 'packages/config', 'packages/tools-client', 'packages/ui'],
  'apps/api': ['packages/core', 'packages/config', 'packages/engines'],
};
