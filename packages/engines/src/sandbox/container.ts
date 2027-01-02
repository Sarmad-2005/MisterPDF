/**
 * Container isolation: `ContainerLauncher`, through which every engine adapter's program
 * runs on a server, and `JobSandbox` over it — one container per program start.
 *
 * ## The binary
 *
 * `docker`, the Docker command-line client, talking to a local Docker Engine. Apache-2.0
 * (Moby and the Docker CLI). Written against **Docker 24 up to below 40**: the adapter uses
 * `--pull never` (Docker 20.10), `--mount type=bind`, `--memory-swap`, `--pids-limit`,
 * `--init` and Go-template `--format` output, all stable since 20.10, and requires cgroup v2
 * for the limits to bind. The image is the operator's (`API_SANDBOX_IMAGE`), pulled at
 * deployment and never at job time.
 *
 * ## What each job gets
 *
 *   - `--network none`: a loopback interface and nothing else. No egress to filter, because
 *     there is no route out of the container at all.
 *   - `--user <uid>:<gid>`, never root: the server's own unprivileged user, so the job can
 *     write the scratch directory the server created; or `nobody` with the scratch
 *     directory handed to it, when the server itself runs as root. `--cap-drop ALL` and
 *     `no-new-privileges`, so a setuid binary in the image grants nothing.
 *   - `--read-only` root filesystem. The one writable place is the job's workspace,
 *     bind-mounted at the same path it has on the host, and set as the working directory
 *     and `HOME` — so an adapter's arguments, which name files in its workspace, mean the
 *     same inside the container as they do outside.
 *   - `/tmp` a private tmpfs: `noexec`, `nosuid`, `nodev`, and in memory, so it counts
 *     against the container's memory limit and nothing in it ever reaches a disk (INV-6);
 *     it goes when the container does. LibreOffice needs it — it puts its single-instance
 *     pipe in `/tmp` or `/var/tmp` whatever `TMPDIR` says, and refuses to start with
 *     neither writable. `TMPDIR` is `/tmp` as well, not the workspace: programs make Unix
 *     sockets there, and a workspace under a long host path — macOS puts temporary
 *     directories under `/var/folders/...` — overruns the 104-byte socket path limit
 *     (Chromium's `SingletonSocket` did).
 *   - `--memory` with `--memory-swap` equal to it, `--cpus`, `--pids-limit`.
 *   - `--init`, so that the container's first process reaps whatever the program forks.
 *   - `--log-driver none`. The default driver writes a container's output to the host's
 *     disk, and a conversion engine's output can quote the document it was given (INV-6).
 *   - `--pull never`. A job cannot be the thing that fetches code from a registry.
 *
 * ## Killed and reaped (FR-223)
 *
 * Containers are not started with `--rm`: the adapter removes every one itself, after
 * reading how it ended, and confirms the removal.
 *
 * Killing `docker run` does not stop the container: the client is only attached to it.
 * So at the deadline or on cancellation the adapter kills the client's process group *and*
 * removes the container by name with `rm --force`, which kills every process in the
 * container's cgroup and removes it; then it asks whether the container still exists, and
 * repeats the removal until it does not. A job that overran is gone, not finishing quietly.
 *
 * Every container carries a label naming this deployment and its start time, so the sweep
 * can kill containers whose worker died before it could (`reapStale`, FR-226).
 *
 * ## Known failure modes, and what each becomes
 *
 *   - **Deadline passed.** Container killed and removed; `Timeout`.
 *   - **Memory limit reached.** The kernel kills the program, and the runtime records that
 *     it did (`State.OOMKilled`), which the adapter reads before removing the container;
 *     `OutOfMemory`.
 *   - **Runtime cannot create the container** — daemon down, image not present, a flag the
 *     host refuses. The client exits 125; `EngineFailure` for `isolation`.
 *   - **Program cannot be run** in the image (exit 126 or 127); `EngineFailure`.
 *   - **Program failed** with any other status; `EngineFailure` for the program's capability,
 *     with that status.
 *   - **Cancelled.** Container killed and removed; aborted, not failed.
 *
 * ## Protocol pipes
 *
 * The HTML renderer speaks to its browser over file descriptors 3 and 4, which a container
 * runtime's client cannot pass into a container. With `protocolPipes`, the program is
 * started under `/bin/sh` with fd 3 joined to the container's standard input and fd 4 to
 * its standard output — the program's own standard input and output go to `/dev/null` — and
 * the launcher hands the client's standard input and output to the adapter as the pipes.
 * A pipe is still not a port: the container has no network to listen on.
 *
 * Nothing the runtime or the program prints reaches a caller. Output is held in a bounded
 * buffer for classification and dropped.
 */

import { randomBytes } from 'node:crypto';
import { chownSync, readdirSync } from 'node:fs';
import path from 'node:path';

import type { EngineAvailability, EngineCall, EngineDescription, EngineOutcome } from '../capabilities/engine.js';
import type { JobSandbox, SandboxJob } from '../capabilities/job-sandbox.js';
import type { Launcher } from '../process/launcher.js';
import { ABORTED, completed, engineFailure, probeVersion, processEnding } from '../process/outcome.js';
import { run, start, type RunningProcess, type RunRequest, type RunResult } from '../process/run.js';

export const CONTAINER_ENGINE: EngineDescription = Object.freeze({
  capability: 'isolation',
  binary: 'docker',
  versions: { minimum: [24, 0], belowMajor: 40 },
  licence: 'Apache-2.0',
  failureModes: [
    { symptom: 'deadline-passed', becomes: 'Timeout' },
    { symptom: 'memory-limit-reached', becomes: 'OutOfMemory' },
    { symptom: 'container-not-created', becomes: 'EngineFailure' },
    { symptom: 'program-not-runnable', becomes: 'EngineFailure' },
    { symptom: 'unexplained-exit', becomes: 'EngineFailure' },
  ],
} satisfies EngineDescription);

/** Where containers come from and what each is allowed. From configuration. */
export interface ContainerIsolation {
  /** Absolute path to the runtime's command-line client (`API_SANDBOX_RUNTIME`). */
  readonly runtime: string;
  /**
   * The daemon the client talks to (`API_SANDBOX_ENDPOINT`), a `unix://` socket address.
   * Passed as `--host` on every call: the client is given a throwaway home, so whatever
   * context its own settings would have chosen is never consulted.
   */
  readonly endpoint: string;
  /** The image programs run in (`API_SANDBOX_IMAGE`). Must already be present. */
  readonly image: string;
  readonly memoryBytes: number;
  /** Thousandths of a core. */
  readonly cpuMillis: number;
  readonly pidsLimit: number;
  /**
   * Ephemeral directory the runtime client itself works in (`API_WORK_DIR`). The client is
   * given it as its home, and nothing of a job's is written there.
   */
  readonly clientRoot: string;
  /**
   * Which deployment's containers these are. `reapStale` touches only containers carrying
   * this value, so two deployments — or two test runs — on one host never reap each other's.
   */
  readonly instance: string;
}

export interface ContainerSettings extends Omit<ContainerIsolation, 'clientRoot'> {
  /** Wall-clock deadline for one job (FR-223). */
  readonly timeoutMs: number;
  /** As `ContainerIsolation.clientRoot`. */
  readonly workRoot: string;
}

/** The label every container carries, naming the deployment it belongs to. */
const INSTANCE_LABEL = 'misterpdf.sandbox'; // config-exempt: a label name, not a tunable
/** The label recording when a container was started, in milliseconds since the epoch. */
const STARTED_LABEL = 'misterpdf.started'; // config-exempt: a label name, not a tunable
const CONTAINER_PREFIX = 'misterpdf-job-'; // config-exempt: a naming convention, not a tunable

/** The unprivileged user a program runs as when the server itself is root: `nobody`. */
const NOBODY = 65_534; // config-exempt: the conventional uid and gid of nobody

/** Removal is asked for again until the container is gone, a bounded number of times. */
const REMOVAL_ATTEMPTS = 5; // config-exempt: retry count for an idempotent cleanup, not a tunable

/** How long the client's own housekeeping calls (`rm`, `ps`, `inspect`) may take. */
const HOUSEKEEPING_TIMEOUT_MS = 30_000; // config-exempt: bound on a local control call, not a job limit

/** How the runtime says a container does not exist. The only thing its stderr is read for. */
const NO_SUCH_CONTAINER = /no such (container|object)/i;

const MILLIS_PER_CPU = 1_000; // config-exempt: unit conversion

/** Joins the program's fds 3 and 4 to the container's standard input and output. */
const PIPE_BRIDGE = 'exec "$0" "$@" 3<&0 4>&1 >/dev/null </dev/null'; // config-exempt: a shell redirection, not a tunable
const SHELL = '/bin/sh'; // config-exempt: the POSIX shell every image has
/** The container's private tmpfs, and its `TMPDIR`. */
const CONTAINER_TMP = '/tmp'; // config-exempt: a path inside the container, not a tunable

const housekeeping = (): EngineCall => ({ signal: new AbortController().signal });

/**
 * A launcher whose every start is its own container. See the module comment for what each
 * container gets.
 */
export class ContainerLauncher implements Launcher {
  readonly isolation = 'container' as const;

  constructor(private readonly settings: ContainerIsolation) {}

  start(request: RunRequest): RunningProcess {
    const name = `${CONTAINER_PREFIX}${randomBytes(12).toString('hex')}`;
    let user: string;
    try {
      user = this.userFor(request.cwd);
    } catch {
      return failedStart();
    }
    const interactive = request.protocolPipes === true || request.stdin !== undefined;
    const command =
      request.protocolPipes === true
        ? [SHELL, '-c', PIPE_BRIDGE, request.executable, ...request.args]
        : [request.executable, ...request.args];
    const client = start({
      executable: this.settings.runtime,
      args: ['--host', this.settings.endpoint, ...this.isolation_(name, request, user, interactive), this.settings.image, ...command],
      cwd: this.settings.clientRoot,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
      ...(request.stdin === undefined ? {} : { stdin: request.stdin }),
      ...(request.protocolPipes === true ? { protocolOverStdio: true } : {}),
      // The runtime's client relays the program's standard error as its own.
      ...(request.onStderr === undefined ? {} : { onStderr: request.onStderr }),
    });
    // Whatever happened, the container is gone before `done` resolves. How it ended is read
    // first, because removal erases it.
    const done = client.done.then(async (result): Promise<RunResult> => {
      const outOfMemory = await this.wasKilledForMemory(name);
      const removed = await this.remove(name);
      return {
        ...result,
        ...(outOfMemory ? { outOfMemory } : {}),
        ...(removed ? {} : { startFailure: result.startFailure ?? 'other' }),
      };
    });
    return { toChild: client.toChild, fromChild: client.fromChild, done, stop: client.stop };
  }

  /** The client's version, then the daemon and the image: all three must be there. */
  async availability(call: EngineCall): Promise<EngineAvailability> {
    const version = await probeVersion(
      {
        launcher: { isolation: 'none', start },
        executable: this.settings.runtime,
        args: ['--version'],
        versions: CONTAINER_ENGINE.versions,
        cwd: this.settings.clientRoot,
        timeoutMs: HOUSEKEEPING_TIMEOUT_MS,
      },
      call,
    );
    if (!version.available) return version;
    const image = await this.client(['image', 'inspect', '--format', '{{.Id}}', this.settings.image], call);
    return image.exitCode === 0 ? version : { available: false, reason: 'cannot-start' };
  }

  /** Kill and remove every container of this deployment started more than `olderThanMs` ago. */
  async reapStale(olderThanMs: number, call: EngineCall): Promise<EngineOutcome<number>> {
    const listed = await this.client(
      [
        'ps',
        '--all',
        '--no-trunc',
        '--filter',
        `label=${INSTANCE_LABEL}=${this.settings.instance}`,
        '--format',
        `{{.Names}}\t{{.Label "${STARTED_LABEL}"}}`,
      ],
      call,
    );
    if (call.signal.aborted) return ABORTED;
    if (listed.exitCode !== 0) return engineFailure('isolation', listed.exitCode);

    const cutoff = Date.now() - olderThanMs;
    let reaped = 0;
    for (const line of listed.stdout.split('\n')) {
      const [name = '', started = ''] = line.trim().split('\t');
      if (!name.startsWith(CONTAINER_PREFIX)) continue;
      const startedAt = Number(started);
      if (Number.isFinite(startedAt) && startedAt > cutoff) continue;
      if (await this.remove(name)) reaped += 1;
    }
    return completed(reaped);
  }

  /** Every switch between `run` and the image. See the module comment for each one. */
  private isolation_(name: string, request: RunRequest, user: string, interactive: boolean): readonly string[] {
    const memory = String(this.settings.memoryBytes);
    const workspace = request.cwd;
    const variables = { ...request.env, HOME: workspace, TMPDIR: CONTAINER_TMP };
    return [
      'run',
      '--name',
      name,
      '--label',
      `${INSTANCE_LABEL}=${this.settings.instance}`,
      '--label',
      `${STARTED_LABEL}=${Date.now()}`,
      '--pull',
      'never',
      '--network',
      'none',
      '--user',
      user,
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--read-only',
      '--tmpfs',
      `${CONTAINER_TMP}:rw,noexec,nosuid,nodev,size=${memory}`,
      '--mount',
      `type=bind,source=${workspace},target=${workspace}`,
      '--workdir',
      workspace,
      ...Object.entries(variables).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
      '--memory',
      memory,
      '--memory-swap',
      memory,
      '--cpus',
      String(this.settings.cpuMillis / MILLIS_PER_CPU),
      '--pids-limit',
      String(this.settings.pidsLimit),
      '--init',
      '--log-driver',
      'none',
      ...(interactive ? ['--interactive'] : []),
    ];
  }

  /**
   * The user a program runs as: never root.
   *
   * The server's own user when it is not root, which already owns the workspace. When the
   * server is root, `nobody`, and the workspace and its contents are handed to `nobody`
   * first — the program must be able to write its output and nothing else.
   */
  private userFor(workspace: string): string {
    const uid = process.getuid?.() ?? NOBODY;
    const gid = process.getgid?.() ?? NOBODY;
    if (uid !== 0) return `${uid}:${gid}`;
    const hand = (target: string): void => {
      chownSync(target, NOBODY, NOBODY);
      for (const entry of readdirSync(target, { withFileTypes: true })) {
        const inner = path.join(target, entry.name);
        if (entry.isDirectory()) hand(inner);
        else chownSync(inner, NOBODY, NOBODY);
      }
    };
    hand(workspace);
    return `${NOBODY}:${NOBODY}`;
  }

  /** Whether the kernel killed the container's program for exceeding its memory limit. */
  private async wasKilledForMemory(name: string): Promise<boolean> {
    const state = await this.client(['container', 'inspect', '--format', '{{.State.OOMKilled}}', name], housekeeping());
    return state.exitCode === 0 && state.stdout.trim() === 'true';
  }

  /** Kill and remove a container, and confirm it is gone. Resolves whether it is. */
  private async remove(name: string): Promise<boolean> {
    // Housekeeping runs to completion even when the job was cancelled: a cancelled job
    // must still leave nothing running.
    for (let attempt = 0; attempt < REMOVAL_ATTEMPTS; attempt += 1) {
      const present = await this.client(['container', 'inspect', '--format', '{{.Id}}', name], housekeeping());
      // Gone only when the runtime says so. A failed inspect for any other reason — the
      // daemon not answering — proves nothing, and is retried rather than believed.
      if (present.exitCode !== 0 && NO_SUCH_CONTAINER.test(present.stderr)) return true;
      await this.client(['rm', '--force', name], housekeeping());
    }
    return false;
  }

  private client(args: readonly string[], call: EngineCall): Promise<RunResult> {
    return run({
      executable: this.settings.runtime,
      args: ['--host', this.settings.endpoint, ...args],
      cwd: this.settings.clientRoot,
      timeoutMs: HOUSEKEEPING_TIMEOUT_MS,
      signal: call.signal,
    });
  }
}

/** A start that could not be made, as a process that ended at once. */
function failedStart(): RunningProcess {
  const done = Promise.resolve<RunResult>({
    exitCode: null,
    startFailure: 'other',
    timedOut: false,
    aborted: false,
    stdout: '',
    stderr: '',
  });
  return { toChild: undefined, fromChild: undefined, done, stop: () => undefined };
}

/** `JobSandbox` over the container launcher: one job's program, in one container. */
export class ContainerJobSandbox implements JobSandbox {
  readonly capability = 'isolation' as const;
  private readonly launcher: ContainerLauncher;

  constructor(private readonly settings: ContainerSettings) {
    const { workRoot, timeoutMs: _timeoutMs, ...isolation } = settings;
    this.launcher = new ContainerLauncher({ ...isolation, clientRoot: workRoot });
  }

  availability(call: EngineCall): Promise<EngineAvailability> {
    return this.launcher.availability(call);
  }

  async run(job: SandboxJob, call: EngineCall): Promise<EngineOutcome<null>> {
    if (call.signal.aborted) return ABORTED;
    const [executable = '', ...args] = job.program.command;
    const result = await this.launcher.start({
      executable,
      args,
      cwd: job.scratch,
      timeoutMs: this.settings.timeoutMs,
      signal: call.signal,
    }).done;
    const ending = processEnding(result, 'isolation', this.settings.timeoutMs);
    if (ending !== undefined) return ending;
    if (result.exitCode === 0) return completed(null);
    if (result.exitCode === EXIT_RUNTIME_FAILED) return engineFailure('isolation', result.exitCode);
    return engineFailure(job.program.capability, result.exitCode);
  }

  reapStale(olderThanMs: number, call: EngineCall): Promise<EngineOutcome<number>> {
    return this.launcher.reapStale(olderThanMs, call);
  }
}

/** `docker run`'s own status for its own failures, as opposed to the program's. */
const EXIT_RUNTIME_FAILED = 125; // config-exempt: docker run's documented status for its own failures
