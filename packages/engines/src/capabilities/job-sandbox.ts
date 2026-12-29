/**
 * Running one job's program in isolation — FR-227, SEC-02, FR-223.
 *
 * Every server engine parses untrusted input from the open internet, and the engines this
 * product uses have a documented history of memory-safety vulnerabilities that permit code
 * execution. The control is not a better parser; it is that the parser runs somewhere a
 * compromise is worth nothing: no network to call out on, no account worth having, nothing
 * writable but the job's own files, and a ceiling on memory, CPU, processes and time.
 *
 * The capability is described in those terms and not in a runtime's. A program is a
 * command and the capability it serves; a job is that program and the scratch directory it
 * may write. Which runtime provides the isolation is the adapter's business.
 *
 * ## What every adapter guarantees
 *
 *   - **No network.** Not a filtered one: none. The program sees a loopback interface and
 *     nothing else, so there is no egress to block.
 *   - **Not root.** The program runs as an unprivileged user with every capability dropped
 *     and no way to gain privileges.
 *   - **Read-only, except the scratch directory.** The program's input is in it and its
 *     output goes in it; nothing else it can see is writable.
 *   - **Limits.** Memory (swap included), CPU, a process count, and a wall-clock deadline.
 *   - **Killed and reaped.** At the deadline, or on cancellation, every process the job
 *     started is killed and collected — not abandoned to finish in the background.
 *
 * There is deliberately no adapter that runs a program unisolated. A fake exists for the
 * suites; it runs nothing at all.
 */

import type { EngineCapability } from '@misterpdf/core';

import type { Engine, EngineCall, EngineOutcome } from './engine.js';

/** The file a job's input is placed in, inside its scratch directory. */
export const SCRATCH_INPUT = 'input'; // config-exempt: file name inside the private scratch directory

/** The file a job's program writes its result to, inside its scratch directory. */
export const SCRATCH_OUTPUT = 'output'; // config-exempt: file name inside the private scratch directory

/** What runs inside the sandbox. */
export interface SandboxProgram {
  /** Whose failure a non-zero exit is reported as. */
  readonly capability: EngineCapability;
  /** The command, run with the scratch directory as its working directory. */
  readonly command: readonly string[];
}

export interface SandboxJob {
  /**
   * The job's scratch directory on this host: private, created by the caller, holding
   * `SCRATCH_INPUT`. The only writable place the program can see.
   */
  readonly scratch: string;
  readonly program: SandboxProgram;
}

export interface JobSandbox extends Engine {
  readonly capability: 'isolation';
  /**
   * Run one job. Completed means the program exited successfully; whether it wrote
   * `SCRATCH_OUTPUT` is the caller's to check. Never throws, never rejects.
   */
  run(job: SandboxJob, call: EngineCall): Promise<EngineOutcome<null>>;
  /**
   * Kill and remove every sandbox of this deployment that was started more than
   * `olderThanMs` ago, and report how many there were.
   *
   * For the sweep (FR-226): a worker that dies mid-job cannot kill its own sandbox, and the
   * sweep must not depend on the worker that started a job finishing it.
   */
  reapStale(olderThanMs: number, call: EngineCall): Promise<EngineOutcome<number>>;
}

/**
 * The echo program: the one job there is before any conversion tool exists (FR-222). It
 * copies its input to its output inside the sandbox, so a completed echo job has been
 * through every step a conversion will — upload, inspection, queue, claim, isolation,
 * deadline, output, single-use download, deletion — and changed nothing. A shell utility
 * every image has, rather than an engine; which is why it can be named here.
 */
export const ECHO_PROGRAM: SandboxProgram = Object.freeze({
  capability: 'isolation',
  command: Object.freeze(['cp', SCRATCH_INPUT, SCRATCH_OUTPUT]),
});
