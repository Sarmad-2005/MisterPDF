/**
 * The two boundary enforcers agree — INV-1, INV-2, INV-3.
 *
 * `eslint.config.mjs` and `.dependency-cruiser.cjs` both state the dependency direction,
 * deliberately, because they catch different mistakes: ESLint reasons about one file at a
 * time and points at the line as you type, while dependency-cruiser builds the whole graph
 * and can therefore see a package reached through a chain of otherwise-permitted imports.
 *
 * Two statements of one table is two chances for them to disagree, and a disagreement is
 * worse than either alone: whichever is the more permissive becomes the real rule, quietly.
 * So this asserts they agree, which is what makes the redundancy safe rather than a
 * liability.
 *
 * The check is behavioural rather than textual. For every pair the lint config forbids, a
 * representative module path is built and the dependency-cruiser rules are asked whether
 * any of them forbids it. A rule renamed, reordered or rewritten is fine; a pair that falls
 * through both is not.
 */

import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

import { ALLOWED, WORKSPACES } from './boundaries.mjs';

interface CruiserRule {
  readonly name: string;
  readonly from: { readonly path?: string; readonly pathNot?: string };
  readonly to: { readonly path?: string; readonly pathNot?: string };
}

const require_ = createRequire(import.meta.url);
const cruiser = require_('../.dependency-cruiser.cjs') as { readonly forbidden: CruiserRule[] };

/** A module path that would exist inside a workspace, as the cruiser sees one. */
const moduleIn = (workspace: string): string => `${workspace}/src/example.ts`;

const matches = (pattern: string | undefined, value: string): boolean =>
  pattern === undefined || new RegExp(pattern).test(value);

const excluded = (pattern: string | undefined, value: string): boolean =>
  pattern !== undefined && new RegExp(pattern).test(value);

/**
 * Does any cruiser rule forbid this edge?
 *
 * Only rules that constrain the *path* of what is imported are consulted. `no-circular`
 * and `no-missing-dependencies` are about a property of the edge rather than about where it
 * goes, so they carry no `to.path` and would otherwise read as forbidding everything.
 */
function forbiddenByCruiser(from: string, to: string): string | undefined {
  return cruiser.forbidden.find(
    (rule) =>
      rule.to.path !== undefined &&
      matches(rule.from.path, from) &&
      !excluded(rule.from.pathNot, from) &&
      matches(rule.to.path, to) &&
      !excluded(rule.to.pathNot, to),
  )?.name;
}

/** Every (importer, imported) pair the lint config's table forbids. */
const forbiddenPairs = WORKSPACES.flatMap((importer: string) =>
  WORKSPACES.filter(
    (imported: string) => imported !== importer && !(ALLOWED[importer] ?? []).includes(imported),
  ).map((imported: string) => [importer, imported] as const),
);

describe('the two enforcers state the same table', () => {
  it('has pairs to check, so an empty list cannot pass', () => {
    // Without this the whole file is vacuous if either import stops resolving.
    expect(forbiddenPairs.length).toBeGreaterThan(20);
    expect(cruiser.forbidden.length).toBeGreaterThan(10);
  });

  it.each(forbiddenPairs.map(([importer, imported]) => [importer, imported]))(
    '%s may not import %s, in both enforcers',
    (importer, imported) => {
      const rule = forbiddenByCruiser(moduleIn(importer), moduleIn(imported));
      expect(
        rule,
        `eslint.config.mjs forbids ${importer} → ${imported}; no rule in .dependency-cruiser.cjs does`,
      ).toBeDefined();
    },
  );

  it('forbids nothing the lint config permits', () => {
    // The other direction, and the one that would show up as a build that fails for a
    // change the documented table says is fine.
    const permitted = WORKSPACES.flatMap((importer: string) =>
      (ALLOWED[importer] ?? []).map((imported: string) => [importer, imported] as const),
    );
    expect(permitted.length).toBeGreaterThan(0);

    for (const [importer, imported] of permitted) {
      const rule = forbiddenByCruiser(moduleIn(importer), moduleIn(imported));
      expect(
        rule,
        `${importer} → ${imported} is allowed by eslint.config.mjs and forbidden by ${String(rule)}`,
      ).toBeUndefined();
    }
  });
});

/**
 * The three invariants the brief asked to be enforced mechanically, named.
 *
 * Not a test of behaviour — the behavioural checks are above and in the cruiser itself —
 * but of presence. A rule deleted in a hurry is the failure mode here, and a deletion that
 * takes the invariant's name with it should not pass quietly.
 */
describe('the invariants are named in the cruiser rules', () => {
  const names = cruiser.forbidden.map((rule) => rule.name);

  it.each([['inv-1'], ['inv-2'], ['inv-3']])('%s has at least one rule', (prefix) => {
    expect(names.filter((name) => name.startsWith(prefix)).length).toBeGreaterThan(0);
  });

  it('gives every rule a reason, not just a name', () => {
    // A rule somebody meets in CI for the first time has to explain itself, because the
    // thing they are about to do is delete it.
    for (const rule of cruiser.forbidden as (CruiserRule & { comment?: string })[]) {
      expect(rule.comment, rule.name).toBeDefined();
      expect((rule.comment ?? '').length, rule.name).toBeGreaterThan(40);
    }
  });

  it('makes every rule an error rather than a warning', () => {
    // A warning is a rule nobody acts on. These fail the build.
    for (const rule of cruiser.forbidden as (CruiserRule & { severity?: string })[]) {
      expect(rule.severity, rule.name).toBe('error');
    }
  });
});
