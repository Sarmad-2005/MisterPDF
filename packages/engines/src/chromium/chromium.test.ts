/**
 * The Chromium adapter against a real browser, where one is installed.
 *
 * The SEC-06 checks here are the ones that matter most and cannot be made against the fake:
 * that the network rules hold inside a real browser. A local server counts the requests it
 * receives, and a page that asks it for something must leave the count at zero — because
 * loopback is exactly the address an attacker would use, and the browser's habit of
 * bypassing proxies for loopback is exactly the hole.
 */

import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { en, renderUserMessage } from '@misterpdf/core';

import { describeHtmlRendererContract } from '../testing/contracts.js';
import { HOST_LAUNCHER } from '../process/host.js';
import { engineHosts, type EngineHost } from '../testing/hosts.js';
import { isPdf } from '../testing/fixtures.js';
import type { Launcher } from '../process/launcher.js';
import { run } from '../process/run.js';
import { ContainerLauncher } from '../sandbox/container.js';
import { TEST_SANDBOX_ENDPOINT, TEST_SANDBOX_IMAGE, usableSandboxRuntime } from '../testing/sandbox.js';
import { CONTAINER_CHECK, ChromiumHtmlRenderer, REFUSED_EXIT_CODE, type ChromiumSettings } from './chromium.js';

/**
 * Whether the installed browser can actually be run here, decided before the suite is
 * collected. Installed is not enough: a CI host can carry a Chromium whose sandbox it does
 * not permit, and the adapter refuses to run without one. That is a property of the host,
 * reported by `availability()` as `cannot-start`, and the suite is skipped for it exactly as
 * it is for a missing program.
 */
async function runnable(host: EngineHost): Promise<boolean> {
  if (host.executable === undefined) return false;
  const workRoot = mkdtempSync(path.join(tmpdir(), 'engines-chromium-probe-'));
  try {
    const probe = new ChromiumHtmlRenderer({
      launcher: host.launcher(workRoot),
      executable: host.executable,
      workRoot,
      timeoutMs: 20_000,
      allowedHosts: [],
    });
    return (await probe.availability({ signal: new AbortController().signal })).available;
  } finally {
    rmSync(workRoot, { recursive: true, force: true });
  }
}

const RENDER_TIMEOUT_MS = 30_000;
// Shorter than the test timeout, so a render that hangs is reported as its outcome.
const ADAPTER_TIMEOUT_MS = 20_000;

for (const host of (await engineHosts('html-render')).filter((candidate) => candidate.name === 'container')) {
  const usable = await runnable(host);
  describe.skipIf(!usable)(`ChromiumHtmlRenderer, run ${host.name === 'host' ? 'on this machine' : 'in a container'}`, () => {
    let workRoot: string;
    let server: Server;
    let requestsReceived = 0;
    let port = 0;

    const renderer = (overrides: Partial<ChromiumSettings> = {}): ChromiumHtmlRenderer =>
      new ChromiumHtmlRenderer({
        launcher: host.launcher(workRoot),
        executable: host.executable ?? '',
        workRoot,
        timeoutMs: ADAPTER_TIMEOUT_MS,
        allowedHosts: [],
        ...overrides,
      });

    beforeAll(async () => {
      workRoot = mkdtempSync(path.join(tmpdir(), 'engines-chromium-'));
      server = createServer((_request, response) => {
        requestsReceived += 1;
        response.end('fetched');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)); // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
      port = (server.address() as AddressInfo).port;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(workRoot, { recursive: true, force: true });
    });

    describeHtmlRendererContract(() => renderer(), { skipped: false, slow: true });

    it('reports itself available', async () => {
      const availability = await renderer().availability({ signal: new AbortController().signal });
      expect(availability.available).toBe(true);
    });

    it('renders pasted markup to a PDF', async () => {
      const outcome = await renderer().render(
        {
          source: { kind: 'markup', html: '<h1>quarterly figures</h1><p>rendered</p>' },
          pageSize: 'a4',
          orientation: 'portrait',
          backgrounds: true,
        },
        { signal: new AbortController().signal },
      );
      expect(outcome.status).toBe('completed');
      if (outcome.status === 'completed') expect(isPdf(outcome.value)).toBe(true);
    }, RENDER_TIMEOUT_MS);

    it('fetches nothing from loopback that pasted markup asks for (SEC-06)', async () => {
      requestsReceived = 0;
      const html = [
        `<img src="http://127.0.0.1:${port}/image.png">`, // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
        `<link rel="stylesheet" href="http://localhost:${port}/style.css">`, // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
        `<iframe src="http://127.0.0.1:${port}/frame"></iframe>`, // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
        `<script>fetch('http://127.0.0.1:${port}/script').catch(() => {});</script>`, // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
      ].join('');
      const outcome = await renderer().render(
        { source: { kind: 'markup', html }, pageSize: 'letter', orientation: 'portrait', backgrounds: false },
        { signal: new AbortController().signal },
      );
      expect(outcome.status).toBe('completed');
      expect(requestsReceived).toBe(0);
    }, RENDER_TIMEOUT_MS);

    it('fetches nothing from loopback even when loopback is allowlisted (SEC-06)', async () => {
      requestsReceived = 0;
      const outcome = await renderer({ allowedHosts: ['127.0.0.1', 'localhost'] }).render( // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
        {
          source: { kind: 'markup', html: `<img src="http://127.0.0.1:${port}/image.png">` }, // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
          pageSize: 'a4',
          orientation: 'portrait',
          backgrounds: false,
        },
        { signal: new AbortController().signal },
      );
      expect(outcome.status).toBe('completed');
      expect(requestsReceived).toBe(0);
    }, RENDER_TIMEOUT_MS);

    it('fetches nothing from an allowlisted name that resolves to a private address', async () => {
      requestsReceived = 0;
      const outcome = await renderer({
        allowedHosts: ['rebinding.example'],
        resolve: () => Promise.resolve(['127.0.0.1']), // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
      }).render(
        {
          source: { kind: 'address', url: `http://rebinding.example:${port}/` }, // config-exempt: SEC-06 test, a loopback address the browser is asserted never to reach
          pageSize: 'a4',
          orientation: 'portrait',
          backgrounds: false,
        },
        { signal: new AbortController().signal },
      );
      expect(outcome).toEqual({
        status: 'failed',
        error: { kind: 'NetworkFailure', detail: { phase: 'request' } },
      });
      expect(requestsReceived).toBe(0);
    }, RENDER_TIMEOUT_MS);

    it('kills a render that overruns its deadline and says so', async () => {
      const outcome = await renderer({ timeoutMs: 50 }).render(
        { source: { kind: 'markup', html: '<p>slow</p>' }, pageSize: 'a4', orientation: 'portrait', backgrounds: false },
        { signal: new AbortController().signal },
      );
      expect(outcome).toEqual({ status: 'failed', error: { kind: 'Timeout', detail: { limitMs: 50 } } });
    }, RENDER_TIMEOUT_MS);

    it('stops when the caller cancels, and calls it cancelled rather than failed', async () => {
      const controller = new AbortController();
      const pending = renderer().render(
        { source: { kind: 'markup', html: '<p>cancelled</p>' }, pageSize: 'a4', orientation: 'portrait', backgrounds: false },
        { signal: controller.signal },
      );
      setTimeout(() => controller.abort(), 100);
      expect(await pending).toEqual({ status: 'aborted' });
    }, RENDER_TIMEOUT_MS);

    it('leaves no working files behind, whatever the outcome', () => {
      expect(readdirSync(workRoot)).toEqual([]);
    });
  });
}

/**
 * A launcher for the stand-in suites below, which run on any machine: it does what
 * `CONTAINER_CHECK` does once the check has passed — start the browser with `--no-sandbox`
 * — without the check, so stand-in programs can be driven on a host. It also asserts that
 * every launch it is handed is the checked form, so a launch that skipped the check fails.
 */
const AS_IF_CONFIRMED: Launcher = Object.freeze({
  isolation: 'container' as const,
  start: (request: Parameters<Launcher['start']>[0]) => {
    const [flag, script, browser = '', ...switches] = request.args;
    if (request.executable === '/bin/sh' && flag === '-c' && script === CONTAINER_CHECK) {
      return HOST_LAUNCHER.start({ ...request, executable: browser, args: ['--no-sandbox', ...switches] });
    }
    // The version probe starts the browser directly; it disables nothing.
    expect(request.args).toContain('--version');
    expect(request.args).not.toContain('--no-sandbox');
    return HOST_LAUNCHER.start(request);
  },
});

/**
 * Outside a container the adapter refuses to start the browser at all, because it would be
 * starting it unsandboxed. This runs on every machine — the check refuses before any browser
 * exists, so none needs to be installed — and the stand-in browser records every launch
 * that reaches it, so the suite shows the refusal happened before the browser, not after.
 */
describe('ChromiumHtmlRenderer outside a container', () => {
  let workRoot = '';
  let browser = '';
  let launches = '';
  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'engines-uncontained-'));
    browser = path.join(workRoot, 'chromium');
    launches = path.join(workRoot, 'launches');
    writeFileSync(launches, '');
    writeFileSync(
      browser,
      [
        '#!/bin/sh',
        'for a in "$@"; do [ "$a" = --version ] && { echo "Chromium 130.0.6723.58"; exit 0; }; done',
        `echo "$*" >> '${launches}'`,
        'exec sleep 30',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
  });
  afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

  const renderer = (): ChromiumHtmlRenderer =>
    new ChromiumHtmlRenderer({ launcher: HOST_LAUNCHER, executable: browser, workRoot, timeoutMs: 10_000, allowedHosts: [] });
  const call = (): { signal: AbortSignal } => ({ signal: new AbortController().signal });

  it('refuses a render, as an engine failure naming the refusal, without starting the browser', async () => {
    const outcome = await renderer().render(
      { source: { kind: 'markup', html: '<p>x</p>' }, pageSize: 'a4', orientation: 'portrait', backgrounds: false },
      call(),
    );
    expect(outcome).toEqual({
      status: 'failed',
      error: {
        kind: 'EngineFailure',
        detail: { capability: 'html-render', exitCode: null, refusal: 'unsandboxed-outside-container' },
      },
    });
    expect(readFileSync(launches, 'utf8')).toBe('');
  });

  it('tells the user it is the set-up that is wrong, and why', async () => {
    const outcome = await renderer().render(
      { source: { kind: 'markup', html: '<p>x</p>' }, pageSize: 'a4', orientation: 'portrait', backgrounds: false },
      call(),
    );
    if (outcome.status !== 'failed') throw new Error(`expected a refusal, got ${outcome.status}`);
    expect(renderUserMessage(outcome.error, en)).toMatch(/may not run unsandboxed outside a container/);
  });

  it('reports itself unable to start, so an operator learns at startup', async () => {
    expect(await renderer().availability(call())).toEqual({ available: false, reason: 'cannot-start' });
    expect(readFileSync(launches, 'utf8')).toBe('');
  });

  it('refuses straight from the check, with nothing to exec', async () => {
    // The check on its own, on this host, given a program that would succeed if it ran.
    const result = await run({
      executable: '/bin/sh',
      args: ['-c', CONTAINER_CHECK, '/bin/echo', 'ran'],
      cwd: workRoot,
      timeoutMs: 10_000,
      signal: call().signal,
    });
    expect(result.exitCode).toBe(REFUSED_EXIT_CODE);
    expect(result.stdout).toBe('');
  });

  it('leaves no working files behind', () => {
    expect(readdirSync(workRoot).sort()).toEqual(['chromium', 'launches']);
  });
});

/**
 * The check itself, in real containers: it passes in the job container exactly as the
 * launcher starts it, and refuses in a container that lacks any one of the properties it
 * relies on. Without this, "refuses outside a container" could be a check that refuses
 * everywhere, and "renders in a container" one that confirms anything.
 */
const runtimeRoot = mkdtempSync(path.join(tmpdir(), 'engines-check-runtime-'));
const dockerClient = await usableSandboxRuntime(runtimeRoot);
rmSync(runtimeRoot, { recursive: true, force: true });

describe.skipIf(dockerClient === undefined)('CONTAINER_CHECK, in a container', () => {
  let workRoot = '';
  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'engines-check-'));
  });
  afterAll(() => rmSync(workRoot, { recursive: true, force: true }));
  const signal = (): AbortSignal => new AbortController().signal;

  it('confirms the job container, and executes the program with --no-sandbox', async () => {
    const launcher = new ContainerLauncher({
      runtime: dockerClient ?? '',
      endpoint: TEST_SANDBOX_ENDPOINT,
      image: TEST_SANDBOX_IMAGE,
      memoryBytes: 256 * 1024 * 1024,
      cpuMillis: 1_000,
      pidsLimit: 64,
      clientRoot: workRoot,
      instance: 'container-check-suite',
    });
    const result = await launcher.start({
      executable: '/bin/sh',
      args: ['-c', CONTAINER_CHECK, '/bin/echo', 'ran'],
      cwd: workRoot,
      timeoutMs: 60_000,
      signal: signal(),
    }).done;
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe('--no-sandbox ran');
  }, 90_000);

  // Each container lacks exactly one property the job container has.
  const lacking: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['refuses in a container with a network', ['--read-only', '--user', '65534:65534']],
    ['refuses in a container whose root is writable', ['--network', 'none', '--user', '65534:65534']],
    ['refuses in a container running as root', ['--network', 'none', '--read-only', '--user', '0:0']],
  ];
  for (const [title, switches] of lacking) {
    it(title, async () => {
      const result = await run({
        executable: dockerClient ?? '',
        args: ['--host', TEST_SANDBOX_ENDPOINT, 'run', '--rm', '--pull', 'never', ...switches, TEST_SANDBOX_IMAGE, '/bin/sh', '-c', CONTAINER_CHECK, '/bin/echo', 'ran'],
        cwd: workRoot,
        timeoutMs: 60_000,
        signal: signal(),
      });
      expect(result.exitCode).toBe(REFUSED_EXIT_CODE);
      expect(result.stdout).toBe('');
    }, 90_000);
  }
});

describe('ChromiumHtmlRenderer, given a program that claims to be a browser and cannot run', () => {
  let workRoot = '';
  let impostor = '';
  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'engines-impostor-'));
    impostor = path.join(workRoot, 'chromium');
    // Prints a supported version for any arguments and exits, as a browser does when the
    // host forbids its sandbox: the banner works, the pipe never answers.
    writeFileSync(impostor, '#!/bin/sh\necho "Chromium 130.0.6723.58"\nexit 1\n', { mode: 0o755 });
  });
  afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

  const impostorRenderer = (): ChromiumHtmlRenderer =>
    new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: impostor, workRoot, timeoutMs: 10_000, allowedHosts: [] });

  it('reports it as unable to start, not as available', async () => {
    expect(await impostorRenderer().availability({ signal: new AbortController().signal })).toEqual({
      available: false,
      reason: 'cannot-start',
    });
  });

  it('fails a render as an engine failure, and leaves nothing behind', async () => {
    const outcome = await impostorRenderer().render(
      { source: { kind: 'markup', html: '<p>x</p>' }, pageSize: 'a4', orientation: 'portrait', backgrounds: false },
      { signal: new AbortController().signal },
    );
    expect(outcome).toEqual({
      status: 'failed',
      error: { kind: 'EngineFailure', detail: { capability: 'html-render', exitCode: 1 } },
    });
    expect(readdirSync(workRoot)).toEqual(['chromium']);
  });
});

/**
 * Every launch of the browser gets a profile directory of its own, and that directory goes.
 *
 * Without `--user-data-dir` a browser opens the host's default profile — on a developer's
 * machine their own browser profile, whose first open on macOS asks the login keychain for a
 * key and prompts them. These tests read the switches each launch was actually started with,
 * from a stand-in program that writes its arguments down, so they need no browser installed
 * and fail the moment the switch is dropped from any launch: the version probe, the start
 * check, or a render.
 */
describe('ChromiumHtmlRenderer launch profile', () => {
  let binaries = '';
  let workRoot = '';
  const workRoots: string[] = [];
  let record = '';
  let recorder = '';
  let hanging = '';

  // One line per launch, its arguments separated by tabs. Answers `--version` as a supported
  // browser does and refuses everything else; the hanging variant never answers a launch.
  const script = (onLaunch: string): string =>
    [
      '#!/bin/sh',
      `{ for a in "$@"; do printf '%s\\t' "$a"; done; printf '\\n'; } >> '${record}'`,
      'for a in "$@"; do [ "$a" = --version ] && { echo "Chromium 130.0.6723.58"; exit 0; }; done',
      onLaunch,
      '',
    ].join('\n');

  beforeAll(() => {
    binaries = mkdtempSync(path.join(tmpdir(), 'engines-recorder-'));
    record = path.join(binaries, 'launches');
    recorder = path.join(binaries, 'chromium');
    hanging = path.join(binaries, 'chromium-hanging');
    writeFileSync(recorder, script('exit 1'), { mode: 0o755 });
    writeFileSync(hanging, script('exec sleep 30'), { mode: 0o755 });
  });
  afterAll(() => rmSync(binaries, { recursive: true, force: true }));

  const markup = {
    source: { kind: 'markup', html: '<p>x</p>' },
    pageSize: 'a4',
    orientation: 'portrait',
    backgrounds: false,
  } as const;

  /** Run every kind of launch the adapter makes, and return each launch's profile switch values. */
  async function profilesOfEveryLaunch(): Promise<string[][]> {
    workRoot = mkdtempSync(path.join(tmpdir(), 'engines-profile-'));
    workRoots.push(workRoot);
    writeFileSync(record, '');
    const call = { signal: new AbortController().signal };
    await new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: recorder, workRoot, timeoutMs: 10_000, allowedHosts: [] }).availability(call);
    await new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: recorder, workRoot, timeoutMs: 10_000, allowedHosts: [] }).render(markup, call);
    const timedOut = await new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: hanging, workRoot, timeoutMs: 2_000, allowedHosts: [] }).render(markup, call);
    expect(timedOut).toEqual({ status: 'failed', error: { kind: 'Timeout', detail: { limitMs: 2_000 } } });

    const launches = readFileSync(record, 'utf8').split('\n').filter((line) => line !== '');
    // The availability call launches twice (probe, start check) and each render once.
    expect(launches.length).toBeGreaterThanOrEqual(4);
    return launches.map((line) =>
      line
        .split('\t')
        .filter((arg) => arg.startsWith('--user-data-dir='))
        .map((arg) => arg.slice('--user-data-dir='.length)),
    );
  }

  afterAll(() => {
    for (const root of workRoots) rmSync(root, { recursive: true, force: true });
  });

  it('passes exactly one --user-data-dir on every launch, the version probe included', async () => {
    const profiles = await profilesOfEveryLaunch();
    for (const profile of profiles) expect(profile).toHaveLength(1);
  }, 30_000);

  it('puts each profile under the system temp directory, fresh per launch, and removes it however the launch ended', async () => {
    const profiles = (await profilesOfEveryLaunch()).flat();
    expect(profiles.length).toBeGreaterThanOrEqual(4);
    for (const profile of profiles) {
      const relative = path.relative(tmpdir(), profile);
      expect(relative.startsWith('..') || path.isAbsolute(relative), `${profile} is under ${tmpdir()}`).toBe(false);
      expect(existsSync(profile), `${profile} was removed`).toBe(false);
    }
    expect(new Set(profiles).size).toBe(profiles.length);
    // Completed probe, failed render, timed-out render: the work root is empty after all of them.
    expect(readdirSync(workRoot)).toEqual([]);
  }, 30_000);
});
