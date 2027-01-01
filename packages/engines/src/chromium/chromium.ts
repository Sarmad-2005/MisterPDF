/**
 * `HtmlRenderer` over a headless Chromium browser.
 *
 * ## The binary
 *
 * Chromium (packaged as `chromium` on Debian, `chromium-browser` on Ubuntu, or as the
 * standalone headless build Chromium publishes), BSD-3-Clause. SRS Appendix C records a
 * headless browser as the FR-207 candidate. Google Chrome runs the same code and works
 * with this adapter, but is distributed under Google's own terms rather than an open
 * licence, so production installs Chromium. Written against **120 and later**: the
 * remote-debugging pipe, `Page.setDocumentContent` and `Page.printToPDF` are all far older,
 * but 120 is where the current headless mode is settled; the upper bound on the major
 * version is wide because the protocol commands used here have been stable for years and
 * the browser releases every four weeks.
 *
 * The browser is driven over its remote-debugging protocol on a pipe (`devtools.ts`) rather
 * than with `--print-to-pdf` on the command line, because the command line cannot render
 * markup without first writing it to a file and loading it from a `file:` URL — and a page
 * loaded from `file:` may embed any other file the process can read. Pasted markup is
 * instead set as the content of a blank page, whose origin can reach no file at all.
 *
 * ## Known failure modes, and what each becomes
 *
 *   - **An address that is not on the allowlist**, or names a private or link-local
 *     address, or is not `http`/`https`: `InvalidInput` (`web-address`), before the browser
 *     starts. See `address-policy.ts`.
 *   - **A page that fails to load** — the name does not resolve, the server refuses, the
 *     allowlisted host has no public address: `NetworkFailure` (`request`).
 *   - **A resource the page asks for from a host not on the allowlist** is not a failure.
 *     The network rules in `network.ts` make the request fail, and the page renders without
 *     it.
 *   - **Not inside a job container.** The browser runs with its own sandbox disabled
 *     (`--no-sandbox`): the job container is the isolation boundary instead (FR-227,
 *     SEC-02). Chromium's sandbox is built on user namespaces, which Docker's default
 *     seccomp profile forbids without capabilities the container deliberately does not
 *     have, and keeping it would mean weakening the container for this one engine. So the
 *     adapter never starts the browser itself: it starts `CONTAINER_CHECK`, which runs in
 *     the environment the browser is about to run in, confirms positively that it is a job
 *     container, and only then executes the browser unsandboxed. Anywhere else the check
 *     exits with `REFUSED_EXIT_CODE` before the browser exists, and the outcome is
 *     `EngineFailure` with the refusal `unsandboxed-outside-container`; `availability()`
 *     reports `cannot-start`. There is no host mode: the browser cannot be run by this
 *     adapter outside a container at all.
 *   - **Deadline.** A page that never finishes loading is killed with its whole process
 *     group — the browser forks a renderer, a GPU process and a network service — and the
 *     outcome is `Timeout`.
 *   - **Anything else**, including the protocol pipe closing early, is `EngineFailure`.
 *
 * Not a failure, but a caller's obligation: the PDF it prints names the browser in its
 * `/Producer` and `/Creator`, which FR-801 says must not reach the user.
 */

import path from 'node:path';

import { createError } from '@misterpdf/core';

import { allowlistOf, refusalFor } from '../capabilities/address-policy.js';
import type { EngineAvailability, EngineCall, EngineDescription, EngineOutcome } from '../capabilities/engine.js';
import type { HtmlRenderer, RenderRequest } from '../capabilities/html-renderer.js';
import { ABORTED, completed, engineFailure, failed, guarded, probeVersion, processEnding } from '../process/outcome.js';
import type { Launcher } from '../process/launcher.js';
import type { RunningProcess } from '../process/run.js';
import { withWorkspace } from '../process/workspace.js';
import { DevToolsPipe } from './devtools.js';
import { networkSwitches, systemResolve, type Resolve } from './network.js';

export const CHROMIUM_ENGINE: EngineDescription = Object.freeze({
  capability: 'html-render',
  binary: 'chromium',
  versions: { minimum: [120, 0], belowMajor: 400 },
  licence: 'BSD-3-Clause',
  failureModes: [
    { symptom: 'address-not-allowlisted', becomes: 'InvalidInput' },
    { symptom: 'private-address', becomes: 'InvalidInput' },
    { symptom: 'page-failed-to-load', becomes: 'NetworkFailure' },
    { symptom: 'not-inside-a-job-container', becomes: 'EngineFailure' },
    { symptom: 'deadline-passed', becomes: 'Timeout' },
    { symptom: 'protocol-pipe-closed', becomes: 'EngineFailure' },
    { symptom: 'unexplained-exit', becomes: 'EngineFailure' },
  ],
} satisfies EngineDescription);

export interface ChromiumSettings {
  /**
   * Where the program runs (FR-227). On a server, always a `ContainerLauncher`: the main
   * entry point exports no other.
   */
  readonly launcher: Launcher;
  /** Absolute path to the browser (`ENGINE_HTML_RENDER_BINARY`). */
  readonly executable: string;
  /** Ephemeral directory job workspaces are created under (`API_WORK_DIR`). */
  readonly workRoot: string;
  /** How long one render may take, loading included, before it is killed (FR-223). */
  readonly timeoutMs: number;
  /** Hosts pages may be fetched from (`ENGINE_HTML_RENDER_ALLOWED_HOSTS`). SEC-06. */
  readonly allowedHosts: readonly string[];
  /** How host names are resolved. Defaults to the system resolver; tests replace it. */
  readonly resolve?: Resolve;
}

/** Paper sizes in inches, which is the unit the print command takes. ISO 216 and ANSI. */
const PAPER_INCHES = {
  a4: { width: 8.27, height: 11.69 },
  letter: { width: 8.5, height: 11 },
} as const; // config-exempt: paper dimensions from ISO 216 and ANSI/ASME Y14.1

/**
 * Resolves once the page and its fonts have finished loading. Evaluated in the page, so it
 * waits for exactly what printing would otherwise race.
 */
const READY = `new Promise((done) => {
  const fonts = () => document.fonts.ready.then(() => done(true));
  if (document.readyState === 'complete') fonts();
  else addEventListener('load', fonts, { once: true });
})`;

/**
 * Switches every launch gets, the version probe included, alongside `profileSwitch`.
 *
 * Keep the browser away from the host's credential store. On macOS a fresh profile asks the
 * login keychain for its encryption key on every start, which prompts whoever is at the
 * machine; on Linux it reaches for the desktop keyring. A renderer holds no secrets worth
 * protecting, so a dummy store is the right answer everywhere, not just in tests.
 */
const PROFILE = [
  '--no-first-run',
  '--no-default-browser-check',
  '--use-mock-keychain',
  '--password-store=basic',
] as const;

/** Switches every render gets: no profile state, no background traffic, no extensions. */
const QUIET = [
  '--headless=new',
  '--remote-debugging-pipe',
  '--disable-extensions',
  '--disable-component-extensions-with-background-pages',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-domain-reliability',
  '--disable-sync',
  '--no-pings',
  '--disable-gpu',
  // A container's /dev/shm is 64MB, which a large page exhausts; the renderer then crashes
  // rather than failing cleanly. Shared memory goes to the workspace's temporary directory.
  '--disable-dev-shm-usage',
  '--hide-scrollbars',
  '--mute-audio',
  ...PROFILE,
] as const;

/**
 * The shell every launch goes through. Not a tunable: `/bin/sh` is in every image and on
 * every host this runs on, and the check is written for POSIX `sh` alone.
 */
const SHELL = '/bin/sh'; // config-exempt: the POSIX shell, not a tunable

/** What `CONTAINER_CHECK` exits with when it refuses. Distinct from anything Chromium uses. */
export const REFUSED_EXIT_CODE = 97; // config-exempt: a private protocol between the check and the adapter

/**
 * Run as `sh -c CONTAINER_CHECK <browser> <switches...>`, in the environment the browser is
 * about to run in. Executes the browser with `--no-sandbox` only if all four hold, each a
 * property the job container is started with and an ordinary host does not have:
 *
 *   1. `/.dockerenv` exists — the runtime creates it in every container it starts;
 *   2. the root filesystem is mounted read-only — the container's `--read-only`;
 *   3. no network interface but loopback is up — the container's `--network none`.
 *      Up, not present: some kernels (Docker Desktop's among them) create dormant tunnel
 *      devices in every network namespace, and those are never brought up;
 *   4. the process is not root — the container's `--user`.
 *
 * Positive evidence, not an assumption: nothing here trusts a setting, a variable or the
 * launcher's own description of itself. Anything missing — no `/proc`, as on macOS, or a
 * container started with a network — and it exits `REFUSED_EXIT_CODE` without starting
 * anything.
 */
export const CONTAINER_CHECK = [
  'refuse() { exit ' + String(REFUSED_EXIT_CODE) + '; }',
  '[ -f /.dockerenv ] || refuse',
  'root=""',
  '[ -r /proc/mounts ] || refuse',
  'while read -r _ point _ options _; do [ "$point" = / ] && root="$options"; done < /proc/mounts',
  'case "$root" in ro|ro,*) ;; *) refuse ;; esac',
  '[ -d /sys/class/net ] || refuse',
  'for interface in /sys/class/net/*; do',
  '  [ -d "$interface" ] && [ "${interface##*/}" != lo ] || continue',
  '  [ -r "$interface/flags" ] || refuse',
  '  [ $(( $(cat "$interface/flags") & 1 )) -eq 0 ] || refuse',
  'done',
  '[ -d /sys/class/net/lo ] || refuse',
  '[ "$(id -u)" != 0 ] || refuse',
  'exec "$0" --no-sandbox "$@"',
].join('\n'); // config-exempt: a shell program, not a tunable

/**
 * The profile directory of one launch: inside that launch's own `mkdtemp` workspace, which
 * `withWorkspace` removes however the launch ends. Without it the browser opens the host's
 * real user-data directory — a person's own browser profile on a developer's machine.
 */
function profileSwitch(workspace: string): string {
  return `--user-data-dir=${path.join(workspace, 'profile')}`;
}

export class ChromiumHtmlRenderer implements HtmlRenderer {
  readonly capability = 'html-render' as const;
  private readonly allowlist: ReadonlySet<string>;

  constructor(private readonly settings: ChromiumSettings) {
    this.allowlist = allowlistOf(settings.allowedHosts);
  }

  /**
   * The version, and then a real start: a browser that prints a supported version can still
   * be unable to run here — most often because this is not a job container, and
   * `CONTAINER_CHECK` refuses. Starting it the way a render does, and asking it for its
   * version over the pipe, is the only check that finds that before a user's job does.
   */
  async availability(call: EngineCall): Promise<EngineAvailability> {
    // Even a version probe gets a profile of its own: no launch of this program may ever
    // fall back to the host's default user-data directory, whose first open on macOS asks the
    // login keychain for a key and prompts whoever is at the machine.
    const version = await withWorkspace(this.settings.workRoot, (directory) =>
      probeVersion(
        {
          launcher: this.settings.launcher,
          executable: this.settings.executable,
          args: [...PROFILE, profileSwitch(directory), '--version'],
          versions: CHROMIUM_ENGINE.versions,
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
        },
        call,
      ),
    );
    if (!version.available) return version;
    try {
      const started = await withWorkspace(this.settings.workRoot, async (directory) => {
        const browser = this.launch(directory, await networkSwitches(new Set(), systemResolve), call);
        if (browser.toChild === undefined || browser.fromChild === undefined) {
          browser.stop();
          await browser.done;
          return false;
        }
        const pipe = new DevToolsPipe(browser.toChild, browser.fromChild);
        const answered = await Promise.race([
          pipe.send('Browser.getVersion').then(
            () => true,
            () => false,
          ),
          browser.done.then(() => false),
        ]);
        browser.stop();
        await browser.done;
        return answered;
      });
      return started ? version : { available: false, reason: 'cannot-start' };
    } catch {
      return { available: false, reason: 'cannot-start' };
    }
  }

  /** Start the browser in a workspace, with the switches every use of it gets. */
  private launch(directory: string, network: readonly string[], call: EngineCall): RunningProcess {
    return this.settings.launcher.start({
      executable: SHELL,
      args: ['-c', CONTAINER_CHECK, this.settings.executable, ...QUIET, profileSwitch(directory), ...network, 'about:blank'],
      cwd: directory,
      timeoutMs: this.settings.timeoutMs,
      signal: call.signal,
      protocolPipes: true,
    });
  }

  render(request: RenderRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    if (
      request.source.kind === 'address' &&
      refusalFor(request.source.url, this.allowlist) !== undefined
    ) {
      return Promise.resolve(failed(createError('InvalidInput', { expectation: 'web-address' })));
    }

    return guarded('html-render', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        const network = await networkSwitches(this.allowlist, this.settings.resolve ?? systemResolve);
        if (call.signal.aborted) return ABORTED;

        const browser = this.launch(directory, network, call);
        if (browser.toChild === undefined || browser.fromChild === undefined) {
          browser.stop();
          await browser.done;
          return engineFailure('html-render', null);
        }

        const pipe = new DevToolsPipe(browser.toChild, browser.fromChild);
        let outcome: EngineOutcome<Uint8Array> | undefined;
        try {
          outcome = await Promise.race([
            this.print(pipe, request),
            browser.done.then(() => undefined),
          ]);
        } catch {
          outcome = undefined;
        }
        browser.stop();
        const result = await browser.done;

        if (result.aborted) return ABORTED;
        if (outcome !== undefined) return outcome;
        if (result.exitCode === REFUSED_EXIT_CODE) {
          return failed(
            createError('EngineFailure', {
              capability: 'html-render',
              exitCode: null,
              refusal: 'unsandboxed-outside-container',
            }),
          );
        }
        return (
          processEnding(result, 'html-render', this.settings.timeoutMs) ??
          engineFailure('html-render', result.exitCode)
        );
      }),
    );
  }

  /** Open a page, load the source into it, and print it. */
  private async print(pipe: DevToolsPipe, request: RenderRequest): Promise<EngineOutcome<Uint8Array>> {
    const { targetId } = await pipe.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await pipe.send('Target.attachToTarget', { targetId, flatten: true });
    if (typeof sessionId !== 'string') return engineFailure('html-render', null);
    await pipe.send('Page.enable', {}, sessionId);

    if (request.source.kind === 'markup') {
      const { frameTree } = await pipe.send('Page.getFrameTree', {}, sessionId);
      const frameId = (frameTree as { readonly frame?: { readonly id?: unknown } } | undefined)?.frame?.id;
      if (typeof frameId !== 'string') return engineFailure('html-render', null);
      await pipe.send('Page.setDocumentContent', { frameId, html: request.source.html }, sessionId);
    } else {
      const loaded = pipe.next('Page.loadEventFired', sessionId);
      const navigation = await pipe.send('Page.navigate', { url: request.source.url }, sessionId);
      if (typeof navigation['errorText'] === 'string' && navigation['errorText'].length > 0) {
        loaded.catch(() => undefined);
        return failed(createError('NetworkFailure', { phase: 'request' }));
      }
      await loaded;
    }
    await pipe.send('Runtime.evaluate', { expression: READY, awaitPromise: true }, sessionId);

    const paper = PAPER_INCHES[request.pageSize];
    const { data } = await pipe.send(
      'Page.printToPDF',
      {
        paperWidth: paper.width,
        paperHeight: paper.height,
        landscape: request.orientation === 'landscape',
        printBackground: request.backgrounds,
        preferCSSPageSize: true,
        displayHeaderFooter: false,
        transferMode: 'ReturnAsBase64',
      },
      sessionId,
    );
    if (typeof data !== 'string') return engineFailure('html-render', null);
    return completed(new Uint8Array(Buffer.from(data, 'base64')));
  }
}
