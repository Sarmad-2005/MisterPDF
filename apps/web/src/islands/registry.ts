/**
 * Which island a tool route mounts — D-15, INV-5.
 *
 * INV-5 says adding a tool touches no routing code. Until this file that was true of paths,
 * titles, meta descriptions, canonical URLs, structured data, navigation and the sitemap,
 * and false of one thing: `[tool].astro` carried a `tool.id ===` branch per tool, each
 * mounting a different component with a different prop set. A third tool had to edit the
 * route template, which is the one edit the invariant promises nobody has to make.
 * `docs/duplication-report.md` records it as D-15, the structural finding of the change that
 * built the second tool rather than a tidying one.
 *
 * The mapping cannot live in `packages/core`: a leaf that imports no internal package cannot
 * name a Preact component, and an island belongs to `apps/web`, which is the only package
 * that knows what a bundle is. So it lives here, and it is resolved by slug.
 *
 * ## Why the mapping is a directory and not a table
 *
 * D-15 sketched a `Record<RegisteredToolId, { Component, props }>` in TypeScript, and that
 * shape does not survive contact with Astro. A client directive needs the component to be
 * imported by the `.astro` file that carries the directive — a component arriving from a
 * table in another module fails the build with `NoMatchingImport`, because the hydration
 * script is generated from the template's own imports. The table was tried first; this is
 * what the build said.
 *
 * What *can* be resolved dynamically is an Astro component, which is server-rendered and has
 * no hydration script of its own. So each tool owns one `.astro` file under `mounts/`, named
 * for its slug, which imports its island and hands it its props; the `client:load` directive
 * sits inside that file beside the import it needs. `mountFor` finds the file by name, and
 * `[tool].astro` renders whatever comes back without knowing which tool it is looking at.
 *
 * The cost is honest and worth stating: a mount file is an `.astro` file, and no lint rule
 * sees one — dependency-cruiser parses TypeScript and the ESLint boundary globs are
 * `.ts`/`.tsx`. D-15 hoped to shrink that blind spot and this widens it by one file per
 * tool. What holds the line instead is `routes.test.ts`, which asserts the correspondence in
 * both directions (a client-tier tool with no mount, a mount with no registry entry) and
 * that each mount names its own island and nothing else.
 *
 * ## Why configuration is a parameter
 *
 * `packages/config` reads the environment, and a browser bundle has only the `PUBLIC_`
 * prefixed part of it, so an island that imported the config module would build and then
 * fail on a visitor's phone (INV-4). The route reads configuration at build time and the
 * numbers travel as props. Only the type is imported here, and `verbatimModuleSyntax`
 * erases it.
 *
 * ## What this file does not decide
 *
 * Which chunk the engine lands in. That is FR-501, decided by the island's own
 * `new Worker(new URL(...))` call. Astro emits one hydration script per island it actually
 * renders, so a route still ships its own island and nothing else, however many mounts the
 * directory holds — a property of the build rather than of this code, and asserted against
 * the built output in `routes.test.ts`.
 */

/// <reference types="astro/client" />
// `import.meta.glob` is Vite's, and `astro/client` is what declares it. `astro check` pulls
// those types in by itself; the root TypeScript project does not, and there is one project
// for the whole tree (no per-package tsconfig, deliberately — strictness cannot drift). So
// the reference is stated here, in the one file that needs it.

import type { WebConfig } from '@misterpdf/config';
import type { RegisteredToolId, ToolRegistryEntry } from '@misterpdf/core';

/**
 * One tool's mount, as a route renders it.
 *
 * Described structurally rather than as `typeof import('./mounts/merge-pdf.astro').default`,
 * which was the first attempt and named a tool in the one file that must not: a shared module
 * that mentions `merge-pdf` is a shared module a third tool might have to be added to, and a
 * test here asserts that no route code names a tool at all.
 *
 * Every mount takes the same two props — the registry entry and the web configuration — and
 * differs only in what it does with them, so the signature is the whole of what they share.
 */
export interface ToolMountProps {
  readonly tool: ToolRegistryEntry;
  readonly web: WebConfig;
}

export type ToolMount = (props: ToolMountProps) => unknown;

/**
 * Every mount file, keyed by the path it was found at.
 *
 * Eager, because a route is rendered at build time and there is nothing to defer: this is
 * the server bundle, which never reaches a browser. The client bundle is decided by the
 * hydration scripts Astro emits for the islands a page actually rendered, which is one.
 */
const MOUNTS = import.meta.glob<{ readonly default: ToolMount }>('./mounts/*.astro', {
  eager: true,
});

/** The path convention, in one place, so the lookup and the test agree about it. */
export function mountPathFor(id: string): string {
  return `./mounts/${id}.astro`;
}

/**
 * The mount for a tool, or `undefined` for one that has none.
 *
 * `undefined` rather than a throw: a server-tier route (FR-200) is a legitimate page with no
 * island at all, and the route template renders its explanatory content either way. A
 * client-tier tool with no mount is the failure case, and it fails in `routes.test.ts` at
 * build time rather than as a blank space on a page nobody opened.
 */
export function mountFor(id: RegisteredToolId): ToolMount | undefined {
  return MOUNTS[mountPathFor(id)]?.default;
}

/**
 * The slugs that have a mount file, for the correspondence test.
 *
 * Read from the glob rather than from a list, so a mount file added without a registry entry
 * is visible to the test. A hand-written list would make the test agree with itself.
 */
export function mountedToolIds(): readonly string[] {
  return Object.keys(MOUNTS).map((path) => path.slice('./mounts/'.length, -'.astro'.length));
}
