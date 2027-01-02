/**
 * Every suite that starts real containers is in `CONTAINER_SUITES`, and everything in that
 * list starts them.
 *
 * `vitest.config.ts` runs the listed suites after everything else, one file at a time,
 * because suites that share the container daemon oversubscribe it: jobs queue past their
 * deadlines, and the failures look like isolation bugs (FR-223, FR-227). A suite left off the
 * list still passes. It runs in the parallel project, beside every other file, and competes
 * for the daemon unnoticed. Docling's and PDFium's suites sat there until someone read the
 * list, so this reads it instead.
 *
 * A suite reaches a real runtime through one of three names from the engines harness:
 * `engineHosts` (an engine program in its image), `usableSandboxRuntime` (the job sandbox's
 * runtime) and `TEST_SANDBOX_ENDPOINT` (the daemon itself). A suite naming one of them belongs
 * on the list. A module outside the harness that names one could be a wrapper that starts
 * containers for suites that name none of the three, so that fails here too: wrap the
 * runtime in the harness, or teach this test the new name.
 *
 * A stand-in runtime is not a container. `apps/api/src/services/jobs/timeout.test.ts` drives
 * the container adapter against a script, on any machine, and stays in the parallel project.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CONTAINER_SUITES } from '../vitest.config.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const SEARCHED = ['apps', 'packages'];
const SKIPPED = new Set(['node_modules', 'dist', '.astro']);
/** The engines harness, where the three names are defined: the one place they may be wrapped. */
const HARNESS = 'packages/engines/src/testing/';
const REACHES_A_RUNTIME = /\b(?:engineHosts|usableSandboxRuntime|TEST_SANDBOX_ENDPOINT)\b/;

/** Every TypeScript file under the workspaces, as a path from the repository root. */
function sources(): string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      if (SKIPPED.has(entry.name)) continue;
      const relative = `${directory}/${entry.name}`;
      if (entry.isDirectory()) walk(relative);
      else if (/\.tsx?$/.test(entry.name)) found.push(relative);
    }
  };
  for (const directory of SEARCHED) walk(directory);
  return found.sort();
}

const isSuite = (file: string): boolean => /\.test\.tsx?$/.test(file);
const reachesARuntime = (file: string): boolean => REACHES_A_RUNTIME.test(readFileSync(path.join(ROOT, file), 'utf8'));

describe('the container suites vitest runs one at a time', () => {
  const files = sources();
  const starting = files.filter((file) => isSuite(file) && reachesARuntime(file));

  it('lists every suite that starts real containers', () => {
    expect(starting.filter((file) => !CONTAINER_SUITES.includes(file))).toEqual([]);
  });

  it('lists nothing that is not such a suite, so a stale entry cannot hide a missing one', () => {
    expect(CONTAINER_SUITES.filter((file) => !starting.includes(file))).toEqual([]);
  });

  it('lists each suite once', () => {
    expect(CONTAINER_SUITES.filter((file, index) => CONTAINER_SUITES.indexOf(file) !== index)).toEqual([]);
  });

  it('finds the runtime reached only from suites and the harness, never through a wrapper elsewhere', () => {
    expect(files.filter((file) => !isSuite(file) && !file.startsWith(HARNESS) && reachesARuntime(file))).toEqual([]);
  });

  it('would see a suite that starts containers, so a silent pass means something', () => {
    // Guards the search itself: a walk that found nothing would pass the first test vacuously.
    expect(starting).toContain('packages/engines/src/docling/docling.test.ts');
    expect(starting).not.toContain('apps/api/src/services/jobs/timeout.test.ts');
  });
});
