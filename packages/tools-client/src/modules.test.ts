/**
 * Every registry entry has a module behind it — INV-5, INV-1, FR-100.
 *
 * The third direction of the registry/route correspondence, and the one that is easiest to
 * miss. `apps/web/src/routes.test.ts` asserts that an entry has a route and that a route has
 * an entry; neither of those notices an entry whose *tool* does not exist. It would be
 * noticed eventually — by a visitor, when the island constructs a worker that imports
 * nothing and the run fails with `Internal`.
 *
 * ## What "has a module" means here
 *
 * Not that a file exists. A path check passes on an empty file, and this is meant to fail on
 * the thing that actually goes wrong: an entry added to the registry before the tool behind
 * it was finished. So the package's own public surface is the subject — if
 * `@misterpdf/tools-client` does not export a `ToolModule` whose `id` is the registry's id,
 * the tool does not exist as far as any caller is concerned, whichever files are on disk.
 *
 * The file-path convention is asserted as well, separately, because three other things rely
 * on it: the worker entry point, the island, and the mount file are all named from the slug,
 * and `routes.test.ts` checks those against the same convention.
 *
 * ## Why only the client tier
 *
 * `tier` is what decides. A server-tier tool (FR-200) is an engine adapter in
 * `packages/engines`, not a module here, and an entry for one would fail this test for being
 * what it is. The filter is on the registry rather than on this package's exports, so the
 * day a server-tier entry lands it is skipped here and owes its own equivalent there.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_REGISTRY, type ToolModule } from '@misterpdf/core';

import * as toolsClient from './index.js';

const packageRoot = join(process.cwd(), 'packages/tools-client/src');

/** The export name a slug implies: `split-pdf` is exported as `splitPdf`. */
function exportNameFor(id: string): string {
  const [first = '', ...rest] = id.split('-');
  return [first, ...rest.map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)].join('');
}

const clientTools = TOOL_REGISTRY.filter((tool) => tool.tier === 'client');

/** The package's exports, by name, without asserting anything about their shape yet. */
const exported: Readonly<Record<string, unknown>> = toolsClient;

function moduleFor(id: string): ToolModule<never> | undefined {
  const value = exported[exportNameFor(id)];
  // A `ToolModule` by shape rather than by `instanceof`: the contract is an interface, there
  // is no class, and `defineTool` returns its argument. What is being established is that the
  // export is a tool and not, say, a type that survived as a value or an options helper that
  // happens to share the name.
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate = value as { readonly id?: unknown; readonly run?: unknown };
  if (typeof candidate.id !== 'string' || typeof candidate.run !== 'function') return undefined;
  return value as ToolModule<never>;
}

describe('every client-tier registry entry has a tool module', () => {
  it('found a registry and a package to check', () => {
    expect(clientTools.length).toBeGreaterThan(0);
    expect(Object.keys(exported).length).toBeGreaterThan(0);
  });

  it.each(clientTools)('$id is exported as a tool module', (tool) => {
    const module = moduleFor(tool.id);
    expect(module, `@misterpdf/tools-client exports no ${exportNameFor(tool.id)}`).toBeDefined();
  });

  it.each(clientTools)('$id declares the identifier the registry gave it', (tool) => {
    // The failure this catches is a copied module: a new tool written from an old one, with
    // the `id` field left as the original's. Everything works, the wrong tool is reported in
    // every analytics event (FR-507), and nothing says so.
    expect(moduleFor(tool.id)?.id).toBe(tool.id);
  });

  it.each(clientTools)('$id lives where the convention says it does', (tool) => {
    // `src/<slug>/<slug>.ts`, which is what the island, the worker and the mount file are all
    // named from. The directory is read rather than the file stat'ed so that a failure can
    // say what is there instead.
    const directories = readdirSync(packageRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(directories, tool.id).toContain(tool.id);
    expect(readdirSync(join(packageRoot, tool.id)), tool.id).toContain(`${tool.id}.ts`);
  });

  /**
   * The other direction, as far as it is meaningful.
   *
   * A tool module with no registry entry is not automatically wrong — `packages/core`'s
   * `ToolId` is deliberately open so a module can exist for the server-side equivalent
   * (FR-601) or the programmatic interface before a route does. What *is* wrong is one that
   * is unreachable: exported, named like a tool, and in no registry and no test.
   *
   * So this asserts the weaker, true thing: every exported tool module's id is either in the
   * registry or in a list of deliberate exceptions, which is empty today and has to be argued
   * for when it is not.
   */
  it('exports no tool module that nothing can reach', () => {
    const registered = new Set<string>(TOOL_REGISTRY.map((tool) => tool.id));
    const unregistered = Object.entries(exported)
      .filter(([, value]) => {
        const candidate = value as { readonly id?: unknown; readonly run?: unknown };
        return typeof candidate?.id === 'string' && typeof candidate?.run === 'function';
      })
      .map(([, value]) => (value as ToolModule).id)
      .filter((id) => !registered.has(id));

    expect(unregistered).toEqual([]);
  });
});
