/**
 * Starting a program from a suite outside this package.
 *
 * INV-2 makes `src/process/run.ts` the only place anything is spawned, and a test is not an
 * exception to an invariant. A suite that needs real processes of its own — the API's
 * proof that two workers share no in-process state (DC-07) — starts them through here,
 * which is that one spawn site with nothing added.
 */

export { start as startProgram, run as runProgram } from '../process/run.js';
export type { RunningProcess, RunRequest, RunResult } from '../process/run.js';
