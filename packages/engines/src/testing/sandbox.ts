/**
 * Container runtimes for the suites: the real one where it can run, and a stand-in.
 *
 * The isolation the product promises (FR-227) can only be shown against a real container
 * runtime, so those suites run where Docker is installed *and* its daemon answers — every
 * CI run — and are skipped on a laptop without it. CI also refuses to pass if they were
 * skipped there (`.github/workflows/ci.yml`), so a runtime that silently stopped working
 * on the runner is a red build rather than a quiet gap.
 *
 * The stand-in is a shell script that answers the handful of runtime commands the adapter
 * issues. It isolates nothing. It exists so that what the adapter *asks* for — every
 * isolation switch, the removal after a deadline — and the pipeline built on top of it can
 * be tested on any machine, by reading the arguments it was started with.
 */

import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { run } from '../process/run.js';
import { installedProgram } from './binaries.js';

/** The image the real-runtime suites run in. Small, and has a shell and `nc`. */
export const TEST_SANDBOX_IMAGE = 'busybox:1.36.1'; // config-exempt: the suites' own image, not the product's (API_SANDBOX_IMAGE)

/**
 * The daemon the real-runtime suites talk to: the system socket where there is one (Linux,
 * CI), else Docker Desktop's per-user socket (a Mac without the system socket enabled).
 * The product reads it from `API_SANDBOX_ENDPOINT`; the suites find it.
 */
export const TEST_SANDBOX_ENDPOINT = `unix://${
  [
    '/var/run/docker.sock', // config-exempt: the suites' search for a local daemon socket
    path.join(homedir(), '.docker', 'run', 'docker.sock'),
  ].find((socket) => existsSync(socket)) ?? '/var/run/docker.sock' // config-exempt: the suites' search for a local daemon socket
}`;

const PROBE_TIMEOUT_MS = 30_000; // config-exempt: bound on a test-setup probe
const PULL_TIMEOUT_MS = 300_000; // config-exempt: bound on fetching the test image once, in test setup

/**
 * The Docker client, if it is installed and its daemon answers, with the test image
 * present (pulled once if it was not). `undefined` otherwise.
 */
export async function usableSandboxRuntime(workRoot: string): Promise<string | undefined> {
  const runtime = installedProgram('isolation');
  if (runtime === undefined) return undefined;
  const call = { cwd: workRoot, signal: new AbortController().signal };
  const host = ['--host', TEST_SANDBOX_ENDPOINT];
  const daemon = await run({ executable: runtime, args: [...host, 'info', '--format', '{{.ServerVersion}}'], timeoutMs: PROBE_TIMEOUT_MS, ...call });
  if (daemon.exitCode !== 0) return undefined;
  const present = await run({ executable: runtime, args: [...host, 'image', 'inspect', TEST_SANDBOX_IMAGE], timeoutMs: PROBE_TIMEOUT_MS, ...call });
  if (present.exitCode === 0) return runtime;
  const pulled = await run({ executable: runtime, args: [...host, 'pull', TEST_SANDBOX_IMAGE], timeoutMs: PULL_TIMEOUT_MS, ...call });
  return pulled.exitCode === 0 ? runtime : undefined;
}

export interface StandInRuntime {
  /** The stand-in's absolute path, to give the adapter as its runtime. */
  readonly executable: string;
  /** A file the stand-in appends each `run`'s arguments to, one line per run, tab-separated. */
  readonly record: string;
  /**
   * A file a `hang` run appends its process id to. Outside the scratch directory, so it can
   * be read after the job's files are gone instead of raced for while they exist.
   */
  readonly pids: string;
}

export interface StandInOptions {
  /** The image name the adapter will pass; what follows it on a `run` is the command. */
  readonly image: string;
  /**
   * What a `run` does. `execute` runs the command in the mounted scratch directory — on
   * this host, unisolated, which is why this is a test helper — and `hang` never finishes.
   */
  readonly onRun: 'execute' | 'hang';
  /** Seconds an `execute` run waits before running its command, to make runs overlap. */
  readonly delaySeconds?: number;
}

/**
 * Write a stand-in runtime into `directory`.
 *
 * Every `run` also appends one line to `runs` in the scratch directory it was given, so a
 * suite can count how many times each job was executed.
 */
export function writeStandInRuntime(directory: string, options: StandInOptions): StandInRuntime {
  const executable = path.join(directory, 'runtime');
  const record = path.join(directory, 'runs.log');
  const pids = path.join(directory, 'pids');
  const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;
  const onRun =
    options.onRun === 'hang'
      ? `echo $$ >> ${quote(pids)}\necho $$ > "$scratch/pid"\nexec sleep 3600`
      : `sleep ${options.delaySeconds ?? 0}\ncd "$scratch" && exec "$@"`;
  const script = [
    '#!/bin/sh',
    '[ "$1" = --host ] && shift 2',
    'case "$1" in',
    '  --version) echo "Docker version 27.0.0, build standin"; exit 0 ;;',
    '  image|ps|rm) exit 0 ;;',
    '  container) echo "Error: No such container: standin" >&2; exit 1 ;;',
    'esac',
    `{ for a in "$@"; do printf '%s\\t' "$a"; done; printf '\\n'; } >> ${quote(record)}`,
    'scratch=""',
    'while [ "$#" -gt 0 ]; do',
    '  case "$1" in',
    '    type=bind,source=*) scratch="${1#type=bind,source=}"; scratch="${scratch%%,target=*}" ;;',
    `    ${quote(options.image)}) shift; break ;;`,
    '  esac',
    '  shift',
    'done',
    'echo run >> "$scratch/runs"',
    onRun,
    '',
  ].join('\n');
  writeFileSync(executable, script);
  chmodSync(executable, 0o755);
  writeFileSync(record, '');
  writeFileSync(pids, '');
  return { executable, record, pids };
}

/** How many times a deadline scenario is tried before its hung run is taken never to start in time. */
const DEADLINE_ATTEMPTS = 5; // config-exempt: retry bound in a test helper

/**
 * Run a scenario that kills a `hang` stand-in at a deadline, until its run is seen to have
 * started before the kill, and return that run's process id.
 *
 * The deadline starts when the runtime client is spawned. On a loaded machine, such as the
 * full suite running beside Docker Desktop, the stand-in can be killed at the deadline
 * before it runs its first line and records its process id. That attempt proves nothing
 * about reaping, because there was no running program to reap, so it is tried again with a
 * fresh stand-in. `attempt` makes its own assertions each time, whatever happened, so
 * every attempt must still end the way the scenario requires. What this adds is that the
 * reaping check runs against a process that was actually started.
 *
 * Throws if no attempt's run ever started, which means something other than load is wrong.
 */
export async function withStartedHang(
  fresh: () => StandInRuntime,
  attempt: (standIn: StandInRuntime) => Promise<void>,
): Promise<number> {
  for (let tried = 0; tried < DEADLINE_ATTEMPTS; tried += 1) {
    const standIn = fresh();
    await attempt(standIn);
    const pid = Number(readFileSync(standIn.pids, 'utf8').trim().split('\n')[0] ?? '');
    if (pid > 0) return pid;
  }
  throw new Error(`the stand-in never started before its deadline in ${String(DEADLINE_ATTEMPTS)} attempts`);
}
