/**
 * Finding an engine's program on the machine running the tests.
 *
 * The real-adapter suites run where the program is installed and are skipped where it is
 * not, which is what lets `make verify` pass on a laptop with none of them and still
 * exercise every adapter on a host that has them. The program is looked for in the places
 * package managers put it, by absolute path: nothing outside `packages/config` reads the
 * environment (INV-4), so `PATH` is not consulted, and the adapters are handed absolute
 * paths in production anyway.
 *
 * Synchronous, because `describe.skipIf` decides while the suite is being collected.
 */

import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export type EngineProgram = 'pdf-structure' | 'office-conversion' | 'ocr' | 'html-render' | 'rasterize' | 'layout-analysis' | 'isolation';

/** Where each program is installed by the package managers developers and CI use. */
const CANDIDATES: Readonly<Record<EngineProgram, readonly string[]>> = {
  'pdf-structure': ['/opt/homebrew/bin/qpdf', '/usr/local/bin/qpdf', '/usr/bin/qpdf'],
  'office-conversion': [
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    '/opt/homebrew/bin/soffice',
    '/usr/local/bin/soffice',
    '/usr/bin/soffice',
    '/usr/lib/libreoffice/program/soffice',
  ],
  ocr: ['/opt/homebrew/bin/tesseract', '/usr/local/bin/tesseract', '/usr/bin/tesseract'],
  'html-render': [
    // Chromium only, never Google Chrome. Chrome is somebody's everyday browser on a
    // developer's machine, and a test suite has no business starting it — on macOS that
    // alone raises login-keychain prompts. Chromium is also what production runs (BSD-3).
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ],
  // The engines image's own program over PDFium (`docker/engines/pages.py`). Nobody installs
  // it on a workstation, so its suite runs in the container only.
  rasterize: [],
  // The layout image's program over Docling (`docker/layout/layout.py`): container only too.
  'layout-analysis': [],
  // The Docker client. Installed is not usable — the daemon may not be running — so the
  // sandbox suites decide with `usableSandboxRuntime()` rather than with this alone.
  // Docker Desktop's per-user install, last, puts it in ~/.docker/bin when the CLI was not
  // installed system-wide — the default on a Mac without an administrator's password.
  isolation: [
    '/usr/bin/docker',
    '/usr/local/bin/docker',
    '/opt/homebrew/bin/docker',
    path.join(homedir(), '.docker', 'bin', 'docker'),
  ],
};

/** The installed program for a capability, or `undefined` if there is none here. */
export function installedProgram(program: EngineProgram): string | undefined {
  return CANDIDATES[program].find((candidate) => {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}
