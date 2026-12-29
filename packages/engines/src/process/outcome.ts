/**
 * Turning what happened to a process into an `EngineOutcome` — every adapter's last step.
 *
 * The failures every program shares are decided here once: the deadline passed, the caller
 * cancelled, the program was not there. What only one program can say — a wrong password,
 * an unreadable header — is that adapter's classifier, which runs after these and before
 * the catch-all. Nothing a program printed survives this module except as a taxonomy kind.
 */

import {
  createError,
  type EngineCapability,
  isToolError,
  type ToolError,
  ToolErrorException,
} from '@misterpdf/core';

import type { EngineAvailability, EngineCall, EngineOutcome, VersionRange } from '../capabilities/engine.js';
import { launch, type Launcher } from './launcher.js';
import type { RunResult } from './run.js';

export const ABORTED: EngineOutcome<never> = Object.freeze({ status: 'aborted' });

export function completed<T>(value: T): EngineOutcome<T> {
  return { status: 'completed', value };
}

export function failed(error: ToolError): EngineOutcome<never> {
  return { status: 'failed', error };
}

/** The catch-all: the engine failed and nothing it said explains why. */
export function engineFailure(
  capability: EngineCapability,
  exitCode: number | null,
): EngineOutcome<never> {
  return failed(createError('EngineFailure', { capability, exitCode }));
}

/**
 * The outcome for the ways any process ends badly, or `undefined` if it ran and exited.
 *
 * Order matters. Cancellation is checked first because a cancelled job is killed, and a
 * killed job also looks timed out or failed; the user asked for it to stop and that is
 * what it did. A start failure is an engine failure with no exit code — an operations
 * problem, not anything about the document.
 */
export function processEnding(
  result: RunResult,
  capability: EngineCapability,
  timeoutMs: number,
): EngineOutcome<never> | undefined {
  if (result.aborted) return ABORTED;
  if (result.timedOut) return failed(createError('Timeout', { limitMs: timeoutMs }));
  if (result.outOfMemory === true) return failed(createError('OutOfMemory', { stage: 'process' }));
  if (result.startFailure !== undefined) return engineFailure(capability, null);
  return undefined;
}

/**
 * Run an adapter's work so that it cannot throw.
 *
 * Anything that escapes — a full disk while writing the input, a protocol message that did
 * not parse — becomes `EngineFailure` with no exit code, unless the caller had already
 * cancelled, in which case it is `aborted`. A `ToolErrorException` thrown deliberately
 * inside the work keeps its kind. An `Error`'s message never leaves: it is the one field
 * here that could hold a path.
 */
export async function guarded<T>(
  capability: EngineCapability,
  call: EngineCall,
  work: () => Promise<EngineOutcome<T>>,
): Promise<EngineOutcome<T>> {
  if (call.signal.aborted) return ABORTED;
  try {
    return await work();
  } catch (error) {
    if (call.signal.aborted) return ABORTED;
    if (error instanceof ToolErrorException) return failed(error.error);
    if (isToolError(error)) return failed(error);
    return engineFailure(capability, null);
  }
}

/** The leading `major.minor` in a program's version banner, if there is one. */
export function versionIn(banner: string): readonly [number, number, string] | undefined {
  const match = /(\d+)\.(\d+)(?:\.\d+)*/.exec(banner);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return [Number.parseInt(match[1], 10), Number.parseInt(match[2], 10), match[0]];
}

export function withinRange(major: number, minor: number, range: VersionRange): boolean {
  const [minimumMajor, minimumMinor] = range.minimum;
  const aboveMinimum = major > minimumMajor || (major === minimumMajor && minor >= minimumMinor);
  return aboveMinimum && major < range.belowMajor;
}

/** How an adapter asks its program for its version. */
export interface VersionProbe {
  /** Where the probe runs: the same launcher the adapter's real work uses. */
  readonly launcher: Launcher;
  readonly executable: string;
  readonly args: readonly string[];
  readonly versions: VersionRange;
  /** A directory the probe may run in. Version banners write nothing, but a cwd is required. */
  readonly cwd: string;
  readonly timeoutMs: number;
  /** Variables the program needs even to print its version. */
  readonly env?: Readonly<Record<string, string>>;
}

/**
 * Ask a program for its version and judge it against the adapter's range. Resolves; never
 * rejects. Some programs print the banner on standard error, so both streams are read.
 */
export async function probeVersion(probe: VersionProbe, call: EngineCall): Promise<EngineAvailability> {
  try {
    const result = await launch(probe.launcher, {
      executable: probe.executable,
      args: probe.args,
      cwd: probe.cwd,
      timeoutMs: probe.timeoutMs,
      signal: call.signal,
      ...(probe.env === undefined ? {} : { env: probe.env }),
    });
    if (result.startFailure !== undefined || result.timedOut || result.aborted) {
      return { available: false, reason: 'missing' };
    }
    const version = versionIn(`${result.stdout}\n${result.stderr}`);
    if (version === undefined) return { available: false, reason: 'unsupported-version' };
    const [major, minor, text] = version;
    return withinRange(major, minor, probe.versions)
      ? { available: true, version: text }
      : { available: false, reason: 'unsupported-version' };
  } catch {
    return { available: false, reason: 'missing' };
  }
}
