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

/** What one render may fetch: small, since every page a test renders is a few hundred bytes. */
const FETCH_LIMITS = { maxFetchBytes: 4 * 1024 * 1024, maxRequests: 50 } as const;

/*
 * The SEC-06 cases. The addresses are the ones the guard is asserted to refuse, and the
 * public one is a name's answer that the test's route sends to a local server: nothing here
 * connects to any of them.
 */
const LOOPBACK = '127.0.0.1'; // config-exempt: SEC-06 test, where the test server listens
const METADATA = '169.254.169.254'; // config-exempt: SEC-06 test, the cloud metadata address the guard must refuse
const PUBLIC = '93.184.216.34'; // config-exempt: SEC-06 test, a public answer the test route sends to a local server
const PRIVATE_LITERALS = [LOOPBACK, '10.0.0.1', '192.168.1.1', METADATA] as const; // config-exempt: SEC-06 test, addresses the guard must refuse

/** What each test name resolves to. */
const NAMES: Readonly<Record<string, readonly string[]>> = {
  'public.example': [PUBLIC],
  'internal.example': ['10.0.0.1'], // config-exempt: SEC-06 test, a private answer the guard must refuse
  'mixed.example': [PUBLIC, '192.168.1.1'], // config-exempt: SEC-06 test, a private answer the guard must refuse
};

const ALLOWED_FOR_TEST = ['public.example', 'internal.example', 'mixed.example', 'nowhere.example'] as const;

function answersFrom(names: Readonly<Record<string, readonly string[]>>): (host: string) => Promise<readonly string[]> {
  return (host) => {
    const found = names[host];
    return found === undefined ? Promise.reject(new Error('not-found')) : Promise.resolve(found);
  };
}

/** What the test server answers, by path. Anything else is answered `fetched`. */
const SITE: Readonly<Record<string, { status: number; headers: Record<string, string>; body: string }>> = {
  '/page': {
    status: 200,
    headers: { 'content-type': 'text/html' },
    body: '<h1>allowed page</h1><img src="http://public.example/image.svg">', // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  },
  '/image.svg': {
    status: 200,
    headers: { 'content-type': 'image/svg+xml' },
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>', // config-exempt: the SVG namespace, a format constant
  },
  '/redirect-to-metadata': {
    status: 302,
    headers: { location: `http://${METADATA}/latest/meta-data/` },
    body: '',
  },
  '/reaching-inside': {
    status: 200,
    headers: { 'content-type': 'text/html' },
    body: [
      '<h1>reaching inside</h1>',
      `<img src="http://${METADATA}/latest/meta-data/">`,
      `<img src="http://${LOOPBACK}/admin">`,
      '<img src="http://internal.example/secret.png">', // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      '<img src="http://public.example/redirect-to-metadata">', // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      `<script>fetch('http://10.0.0.1/').catch(() => {});</script>`, // config-exempt: SEC-06 test, a private address a page script must not reach
    ].join(''),
  },
  '/missing': { status: 404, headers: { 'content-type': 'text/html' }, body: '<h1>not found</h1>' },
};

const live = (): { signal: AbortSignal } => ({ signal: new AbortController().signal });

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
      ...FETCH_LIMITS,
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
    /** Every path the server was asked for, in order: what actually left the adapter. */
    let paths: string[] = [];
    let port = 0;

    const renderer = (overrides: Partial<ChromiumSettings> = {}): ChromiumHtmlRenderer =>
      new ChromiumHtmlRenderer({
        launcher: host.launcher(workRoot),
        executable: host.executable ?? '',
        workRoot,
        timeoutMs: ADAPTER_TIMEOUT_MS,
        allowedHosts: [],
        ...FETCH_LIMITS,
        ...overrides,
      });

    beforeAll(async () => {
      workRoot = mkdtempSync(path.join(tmpdir(), 'engines-chromium-'));
      server = createServer((request, response) => {
        requestsReceived += 1;
        const requested = request.url ?? '';
        paths.push(requested);
        const page = SITE[requested];
        if (page === undefined) {
          response.end('fetched');
          return;
        }
        response.writeHead(page.status, page.headers);
        response.end(page.body);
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

    /**
     * A renderer for the SEC-06 cases below. Every connection the guard allows goes to the
     * test server, whatever address it was checked against — so a request the guard wrongly
     * allowed would arrive, and be counted, rather than fail somewhere out of sight. The
     * guard's checks are the production ones; only where an allowed connection lands moves.
     */
    const guarded = (overrides: Partial<ChromiumSettings> = {}): ChromiumHtmlRenderer =>
      renderer({
        allowedHosts: [...ALLOWED_FOR_TEST],
        resolve: answersFrom(NAMES),
        route: () => ({ address: LOOPBACK, port }),
        ...overrides,
      });

    const address = (url: string): Parameters<ChromiumHtmlRenderer['render']>[0] => ({
      source: { kind: 'address', url },
      pageSize: 'a4',
      orientation: 'portrait',
      backgrounds: false,
    });

    /**
     * What the page itself asked for. The browser also asks every site for its icon, through
     * the guard like any other request, and that request is not what these tests are about.
     */
    const pagePaths = (): string[] => paths.filter((requested) => requested !== '/favicon.ico');

    const refusedAsAddress = {
      status: 'failed',
      error: { kind: 'InvalidInput', detail: { expectation: 'web-address' } },
    } as const;

    it('renders an allowlisted public page, every request made by the guard, not the browser', async () => {
      paths = [];
      const outcome = await guarded().render(address('http://public.example/page'), live()); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      expect(outcome.status).toBe('completed');
      if (outcome.status === 'completed') expect(isPdf(outcome.value)).toBe(true);
      // The page and the image it names: the browser has no network, so both came through.
      expect(pagePaths()).toEqual(['/page', '/image.svg']);
    }, RENDER_TIMEOUT_MS);

    it.each(PRIVATE_LITERALS)(
      'refuses %s even when it is allowlisted, and sends nothing anywhere (SEC-06)',
      async (literal) => {
        paths = [];
        const outcome = await guarded({ allowedHosts: [...ALLOWED_FOR_TEST, literal] }).render(
          address(`http://${literal}/latest/meta-data/`),
          live(),
        );
        expect(outcome).toEqual(refusedAsAddress);
        expect(paths).toEqual([]);
      },
      RENDER_TIMEOUT_MS,
    );

    it('refuses a public page that 302-redirects to 169.254.169.254, and never asks it (SEC-06)', async () => {
      paths = [];
      const outcome = await guarded({ allowedHosts: [...ALLOWED_FOR_TEST, METADATA] }).render(
        address('http://public.example/redirect-to-metadata'), // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
        live(),
      );
      expect(outcome).toEqual(refusedAsAddress);
      // The public page was asked, and answered with the redirect. The metadata address,
      // which the same server would have answered, never was.
      expect(paths).toEqual(['/redirect-to-metadata']);
    }, RENDER_TIMEOUT_MS);

    it.each([
      ['a DNS name that resolves to a private address', 'http://internal.example/'], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      ['a DNS name with one private address among public ones', 'http://mixed.example/'], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ])('refuses %s, and sends nothing anywhere (SEC-06)', async (_case, url) => {
      paths = [];
      expect(await guarded().render(address(url), live())).toEqual(refusedAsAddress);
      expect(paths).toEqual([]);
    }, RENDER_TIMEOUT_MS);

    it('renders a public page without the resources it names on private addresses (SEC-06)', async () => {
      paths = [];
      const outcome = await guarded().render(address('http://public.example/reaching-inside'), live()); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      expect(outcome.status).toBe('completed');
      // The page, and the one resource it names on a public host — which redirected to the
      // metadata address, where it stopped. Nothing private was asked for.
      expect([...pagePaths()].sort()).toEqual(['/reaching-inside', '/redirect-to-metadata']);
    }, RENDER_TIMEOUT_MS);

    it('checks each request afresh, so a name that answers differently later is refused then', async () => {
      paths = [];
      // Public for the page, private for everything after: DNS rebinding between requests.
      let asked = 0;
      const rebinding = (): Promise<readonly string[]> => {
        asked += 1;
        return Promise.resolve(asked === 1 ? [PUBLIC] : [METADATA]);
      };
      const outcome = await guarded({ resolve: rebinding }).render(address('http://public.example/page'), live()); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      expect(outcome.status).toBe('completed');
      expect(paths).toEqual(['/page']);
    }, RENDER_TIMEOUT_MS);

    it('fails a page the server answers with an error, rather than printing the error page', async () => {
      paths = [];
      expect(await guarded().render(address('http://public.example/missing'), live())).toEqual({ // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
        status: 'failed',
        error: { kind: 'NetworkFailure', detail: { phase: 'request' } },
      });
    }, RENDER_TIMEOUT_MS);

    it('fails an allowlisted name that does not resolve as a network failure, not a refusal', async () => {
      paths = [];
      expect(await guarded().render(address('http://nowhere.example/'), live())).toEqual({ // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
        status: 'failed',
        error: { kind: 'NetworkFailure', detail: { phase: 'request' } },
      });
      expect(paths).toEqual([]);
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
    new ChromiumHtmlRenderer({ launcher: HOST_LAUNCHER, executable: browser, workRoot, timeoutMs: 10_000, allowedHosts: [], ...FETCH_LIMITS });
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
    new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: impostor, workRoot, timeoutMs: 10_000, allowedHosts: [], ...FETCH_LIMITS });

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
    await new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: recorder, workRoot, timeoutMs: 10_000, allowedHosts: [], ...FETCH_LIMITS }).availability(call);
    await new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: recorder, workRoot, timeoutMs: 10_000, allowedHosts: [], ...FETCH_LIMITS }).render(markup, call);
    const timedOut = await new ChromiumHtmlRenderer({ launcher: AS_IF_CONFIRMED, executable: hanging, workRoot, timeoutMs: 2_000, allowedHosts: [], ...FETCH_LIMITS }).render(markup, call);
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
