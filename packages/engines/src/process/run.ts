/**
 * The one place a program is started — INV-2, FR-223, FR-227, SEC-02.
 *
 * INV-2 says `packages/engines` is the only package that shells out. This file narrows that
 * once more: inside the package, this is the only module that imports `node:child_process`,
 * and the `inv-2-one-spawn-site` rule in `.dependency-cruiser.cjs` fails the build if any
 * other does. Isolation that is only enforceable when every spawn goes through one place
 * (FR-227) is cheapest to enforce when there is literally one place.
 *
 * What every spawn gets here, so no adapter can forget it:
 *
 *   - **No inherited environment.** The child sees the variables its adapter names and a
 *     working directory, and nothing else. A server's environment holds database URLs and
 *     provider keys (INV-4), and a conversion engine parsing hostile input is the last
 *     process that should be handed them.
 *   - **Its own process group, killed whole.** Office converters and browsers fork. Killing
 *     the parent and leaving its children running is how a terminated job keeps its CPU, so
 *     a deadline or a cancellation signals the group (FR-223: "terminated and its process
 *     reaped").
 *   - **A deadline with no default.** `timeoutMs` is required for the same reason the
 *     bridge's deadlines are: a default would be a hardcoded limit (DC-09).
 *   - **Bounded diagnostics, never returned raw.** `stderr` is kept up to a small cap so an
 *     adapter can recognise a failure by what the program said — and the adapter's
 *     classifier is the only reader. Nothing in `RunResult` is handed to a caller of a
 *     capability: adapters return taxonomy kinds, and SEC-11 forbids a program's own words
 *     reaching a log, because those words quote paths and document content.
 */

import { spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

/**
 * How much of each output stream is kept. Enough for a version banner or the error line
 * a classifier matches on; not enough to hold a document a program decided to echo.
 */
const RETAINED_OUTPUT_BYTES = 64 * 1024; // config-exempt: diagnostic buffer for classification, never surfaced or tuned

export interface RunRequest {
  /** The program. An absolute path, from configuration: no `PATH` is passed to the child. */
  readonly executable: string;
  readonly args: readonly string[];
  /** The job's private working directory, which the adapter's files live in. */
  readonly cwd: string;
  /** Variables the child sees, in addition to `HOME` and `TMPDIR` pointing at `cwd`. */
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
  /** Bytes written to the child's standard input, which is then closed. */
  readonly stdin?: Uint8Array;
  /**
   * Open file descriptors 3 and 4 as pipes — to the child and from it — for programs that
   * speak a protocol over them rather than over a socket. A pipe is not a port: nothing
   * else on the host can connect to it.
   */
  readonly protocolPipes?: boolean;
  /**
   * Carry the protocol over standard input and output instead of fds 3 and 4. For a
   * launcher whose program is a client relaying to a process it cannot hand extra file
   * descriptors to — a container runtime — which bridges them inside. Standard output is
   * then the protocol and is not retained.
   */
  readonly protocolOverStdio?: boolean;
  /**
   * Handed standard error as it arrives, decoded, in whatever pieces it arrives in, for a
   * program that reports its progress there. For the adapter that started it and nothing
   * else: what a program prints can quote its input, so it is parsed for counts and never
   * passed on.
   */
  readonly onStderr?: (text: string) => void;
}

/** Why a program could not be started. */
export type StartFailure = 'missing' | 'not-permitted' | 'other';

export interface RunResult {
  /** Exit status, or `null` when the process ended by signal or never started. */
  readonly exitCode: number | null;
  readonly startFailure: StartFailure | undefined;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  /** The first `RETAINED_OUTPUT_BYTES` of standard output. For classifiers and probes only. */
  readonly stdout: string;
  /** The first `RETAINED_OUTPUT_BYTES` of standard error. For classifiers only. */
  readonly stderr: string;
  /** Set by an isolating launcher when the program was killed for exceeding its memory limit. */
  readonly outOfMemory?: boolean;
}

/** A running program, for the callers that talk to it while it runs. */
export interface RunningProcess {
  /** Fd 3, written by us and read by the child. Present when `protocolPipes` was asked for. */
  readonly toChild: Writable | undefined;
  /** Fd 4, written by the child and read by us. */
  readonly fromChild: Readable | undefined;
  /** Resolves when the process has ended and been reaped. Never rejects. */
  readonly done: Promise<RunResult>;
  /** End the process group now. Idempotent. */
  stop(): void;
}

/** Collect a stream into a capped buffer. */
function retain(stream: Readable | null): () => string {
  const chunks: Buffer[] = [];
  let kept = 0;
  stream?.on('data', (chunk: Buffer) => {
    if (kept >= RETAINED_OUTPUT_BYTES) return;
    const slice = chunk.subarray(0, RETAINED_OUTPUT_BYTES - kept);
    chunks.push(slice);
    kept += slice.length;
  });
  // A stream error after the child exits is not interesting; an unhandled one would crash.
  stream?.on('error', () => undefined);
  return () => Buffer.concat(chunks).toString('utf8');
}

function startFailureOf(error: unknown): StartFailure {
  const code = (error as { readonly code?: unknown } | null)?.code;
  if (code === 'ENOENT') return 'missing';
  if (code === 'EACCES' || code === 'EPERM') return 'not-permitted';
  return 'other';
}

/** Start a program. See the module comment for what it gets. */
export function start(request: RunRequest): RunningProcess {
  const stdio = request.protocolPipes
    ? (['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] as const)
    : (['pipe', 'pipe', 'pipe'] as const);

  let timedOut = false;
  let aborted = request.signal.aborted;
  let startFailure: StartFailure | undefined;

  const child = spawn(request.executable, [...request.args], {
    cwd: request.cwd,
    env: { HOME: request.cwd, TMPDIR: request.cwd, ...request.env },
    stdio: [...stdio],
    detached: true,
    windowsHide: true,
  });

  // Set once the process has been reaped, after which its group id may be reused by an
  // unrelated process and must never be signalled again.
  let reaped = false;
  const stopGroup = (): void => {
    if (child.pid === undefined || reaped) return;
    try {
      // A negative pid signals the whole group `detached` created.
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    }
  };

  const overStdio = request.protocolOverStdio === true;
  const stdout = overStdio ? () => '' : retain(child.stdout);
  const stderr = retain(child.stderr);
  if (request.onStderr !== undefined) {
    const listener = request.onStderr;
    const decoder = new TextDecoder();
    child.stderr?.on('data', (chunk: Buffer) => listener(decoder.decode(chunk, { stream: true })));
  }
  const pipes = child.stdio as readonly unknown[];
  const toChild = overStdio
    ? child.stdin
    : request.protocolPipes
      ? (pipes[3] as Writable | undefined)
      : undefined;
  const fromChild = overStdio
    ? child.stdout
    : request.protocolPipes
      ? (pipes[4] as Readable | undefined)
      : undefined;
  toChild?.on('error', () => undefined);
  fromChild?.on('error', () => undefined);

  const timer = setTimeout(() => {
    timedOut = true;
    stopGroup();
  }, request.timeoutMs);
  const onAbort = (): void => {
    aborted = true;
    stopGroup();
  };
  request.signal.addEventListener('abort', onAbort, { once: true });
  if (aborted) stopGroup();

  const done = new Promise<RunResult>((resolve) => {
    let settled = false;
    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.signal.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        startFailure,
        timedOut,
        aborted,
        stdout: stdout(),
        stderr: stderr(),
      });
    };
    child.on('error', (error) => {
      startFailure = startFailureOf(error);
      // `close` does not always follow an `error` raised by spawn itself.
      if (child.pid === undefined) finish(null);
    });
    child.on('close', (code) => {
      // Children that inherited the group may outlive the parent; end them too.
      stopGroup();
      reaped = true;
      finish(code);
    });
  });

  child.stdin.on('error', () => undefined);
  if (overStdio) {
    // Standard input is the protocol's channel to the child; the caller writes to it.
  } else if (request.stdin !== undefined) {
    child.stdin.end(Buffer.from(request.stdin));
  } else {
    child.stdin.end();
  }

  return { toChild, fromChild, done, stop: stopGroup };
}

/** Run a program to completion. */
export function run(request: RunRequest): Promise<RunResult> {
  return start(request).done;
}
