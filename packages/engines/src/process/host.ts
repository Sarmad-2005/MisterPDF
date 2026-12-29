/**
 * The host launcher: a program started directly, with no isolation at all.
 *
 * For the suites, which run the real adapters against programs installed on the machine
 * running them. Never for a server: a graph rule (`inv-2-host-launcher-only-in-tests`)
 * refuses this module to everything but test files and `src/testing/`, and the package's
 * main entry point does not export it.
 */

import type { Launcher } from './launcher.js';
import { start } from './run.js';

export const HOST_LAUNCHER: Launcher = Object.freeze({ isolation: 'none', start });
