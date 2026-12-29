/**
 * A job's private working directory — DC-08, INV-6, FR-225.
 *
 * Every engine an adapter wraps reads its input from a file and writes its output to one:
 * structural toolkits seek, office converters open by path, OCR engines hand the path to an
 * image library. So file content does touch a filesystem on the server tier, and the
 * guarantees that make that acceptable are made here, once:
 *
 *   - **Under a root the operator chose.** `API_WORK_DIR` names it and `.env.example` says
 *     it must be ephemeral storage. The adapter is handed the root and never picks one.
 *   - **Private.** `mkdtemp` creates it readable by this user alone; a second job on the
 *     host cannot list it.
 *   - **Removed however the work ends** — completed, failed, aborted or thrown. The
 *     retention sweep (FR-226) is the second line, for a process killed before its
 *     `finally` ran; this is the first.
 *   - **Named by nobody.** Files inside it are named by the adapter (`document.pdf`), never
 *     by the user, so no file name reaches a command line, a process listing, or a
 *     program's diagnostic output (SEC-11).
 */

import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';

/** Prefix of every job directory, so the sweep and an operator can recognise them. */
const JOB_DIRECTORY_PREFIX = 'engine-'; // config-exempt: a directory naming convention, not a tunable

/**
 * Run `work` inside a fresh private directory under `root`, and remove the directory
 * afterwards whatever happened.
 */
export async function withWorkspace<T>(
  root: string,
  work: (directory: string) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(path.join(root, JOB_DIRECTORY_PREFIX));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
