/**
 * Where the real-adapter suites run each engine: on this machine, and in a container.
 *
 * Production runs every engine program in a container of its own (FR-227), so an adapter
 * that works on a laptop and not in the container has not been shown to work at all. Each
 * real-adapter suite therefore runs once per host:
 *
 * - **host** — the program installed on this machine, started directly. Where developers
 *   iterate, and the only host a laptop without Docker has.
 * - **container** — the program in the engines image (`docker/engines/Dockerfile`),
 *   started through the same `ContainerLauncher` the server uses: no network, not root,
 *   read-only root, cgroup limits. CI builds the image and refuses to pass if these
 *   suites were skipped (`.github/workflows/ci.yml`).
 *
 * A host that is not available is still returned, with no executable, so the suite shows
 * up as skipped instead of silently not existing.
 */

import { randomBytes } from 'node:crypto';

import type { Launcher } from '../process/launcher.js';
import { HOST_LAUNCHER } from '../process/host.js';
import { run } from '../process/run.js';
import { ContainerLauncher } from '../sandbox/container.js';
import { installedProgram, type EngineProgram } from './binaries.js';
import { TEST_SANDBOX_ENDPOINT } from './sandbox.js';

/** The engines image as CI builds it. Built locally, never pulled. */
export const TEST_ENGINES_IMAGE = 'misterpdf-engines:test'; // config-exempt: the suites' own image tag, built by CI
/** The layout image (`docker/layout/Dockerfile`) as CI builds it. */
export const TEST_LAYOUT_IMAGE = 'misterpdf-layout:test'; // config-exempt: the suites' own image tag, built by CI

type ImageProgram = Exclude<EngineProgram, 'isolation'>;

/** Where each program is inside its image. */
const IN_IMAGE: Readonly<Record<ImageProgram, string>> = {
  'pdf-structure': '/usr/bin/qpdf',
  'office-conversion': '/usr/bin/soffice',
  ocr: '/usr/bin/tesseract',
  'html-render': '/usr/bin/chromium',
  rasterize: '/usr/local/bin/misterpdf-pages',
  'layout-analysis': '/usr/local/bin/misterpdf-layout',
};

/** The image each program is in: the engines image, but for Docling, which has its own. */
const imageOf = (program: ImageProgram): string => (program === 'layout-analysis' ? TEST_LAYOUT_IMAGE : TEST_ENGINES_IMAGE);

/** Room for a browser or an office suite, which start many processes and threads. */
const SUITE_LIMITS = {
  memoryBytes: 2 * 1024 * 1024 * 1024, // config-exempt: test container limit
  cpuMillis: 2_000, // config-exempt: test container limit
  pidsLimit: 512, // config-exempt: test container limit
} as const;

const PROBE_TIMEOUT_MS = 30_000; // config-exempt: bound on a test-setup probe

export interface EngineHost {
  readonly name: 'host' | 'container';
  /** The program's path as the launcher will see it, or `undefined` where unavailable. */
  readonly executable: string | undefined;
  /** The launcher, for adapters whose workspaces are made under `workRoot`. */
  launcher(workRoot: string): Launcher;
}

const runtimes = new Map<string, Promise<string | undefined>>();

/** The Docker client, if its daemon answers and `image` is present. */
function containerRuntime(image: string): Promise<string | undefined> {
  let runtime = runtimes.get(image);
  if (runtime === undefined) {
    runtime = (async () => {
      const client = installedProgram('isolation');
      if (client === undefined) return undefined;
      const call = { cwd: '/', signal: new AbortController().signal, timeoutMs: PROBE_TIMEOUT_MS };
      const found = await run({ executable: client, args: ['--host', TEST_SANDBOX_ENDPOINT, 'image', 'inspect', '--format', '{{.Id}}', image], ...call });
      return found.exitCode === 0 ? client : undefined;
    })();
    runtimes.set(image, runtime);
  }
  return runtime;
}

/** Both hosts for one engine program, each with its executable if it is available there. */
export async function engineHosts(program: ImageProgram): Promise<readonly EngineHost[]> {
  const image = imageOf(program);
  const client = await containerRuntime(image);
  const instance = `engine-suite-${randomBytes(6).toString('hex')}`;
  return [
    { name: 'host', executable: installedProgram(program), launcher: () => HOST_LAUNCHER },
    {
      name: 'container',
      executable: client === undefined ? undefined : IN_IMAGE[program],
      launcher: (workRoot) =>
        new ContainerLauncher({
          runtime: client ?? '',
          endpoint: TEST_SANDBOX_ENDPOINT,
          image,
          clientRoot: workRoot,
          instance,
          ...SUITE_LIMITS,
        }),
    },
  ];
}
