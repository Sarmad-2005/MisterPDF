/**
 * Where an adapter's program runs — FR-227, SEC-02, INV-2.
 *
 * Every adapter starts its program through a `Launcher` it is given, never by calling the
 * spawn site itself, so where a program runs is decided by whoever builds the adapter and
 * not by the adapter. Two exist:
 *
 *   - `ContainerLauncher` (`sandbox/container.ts`): each start is its own container — no
 *     network, not root, read-only but for the job's workspace, held to memory, CPU,
 *     process and time limits, and killed and reaped at its deadline. The only launcher the
 *     package's main entry point exports, and so the only one the server tier can build.
 *   - The host launcher (`process/host.ts`): starts the program directly. For the suites
 *     alone, from `@misterpdf/engines/testing`; a graph rule refuses it to anything else.
 *
 * A launcher runs the request as the adapter wrote it. The workspace (`cwd`) is visible to
 * the program at the same path wherever it runs, so the paths an adapter puts in its
 * arguments mean the same thing in a container as on the host.
 */

import type { RunningProcess, RunRequest, RunResult } from './run.js';

export interface Launcher {
  /** Whether programs started through this launcher are isolated from the host. */
  readonly isolation: 'container' | 'none';
  start(request: RunRequest): RunningProcess;
}

/** Run a program to completion through a launcher. */
export function launch(launcher: Launcher, request: RunRequest): Promise<RunResult> {
  return launcher.start(request).done;
}
