/**
 * `OcrEngine` over the Tesseract command-line program.
 *
 * ## The binary
 *
 * `tesseract`, from the Tesseract OCR project (packaged as `tesseract-ocr` on Debian and
 * Ubuntu, `tesseract` on Homebrew), with the trained data for each language it is asked
 * to read: `eng` and `urd` for FR-208's minimum (Debian: `tesseract-ocr-eng`,
 * `tesseract-ocr-urd`). Apache-2.0. Written against **5.x**, the LSTM engine; 4.x reports
 * layout the same way but reads Urdu markedly worse, and 3.x is a different engine.
 *
 * ## What it reads
 *
 * One page image per call. The tab-separated layout report is parsed by `tsv.ts` into
 * paragraphs, lines and words with fractional boxes; the engine's own plain-text and PDF
 * outputs are not used, because the first loses the layout and the second is a document
 * the OCR tool would then have to take apart again.
 *
 * ## Known failure modes, and what each becomes
 *
 *   - **A language whose trained data is not installed.** Tesseract prints `Failed loading
 *     language` and exits 1. That is a deployment fault rather than anything about the
 *     image, so it is `EngineFailure`; `availability()` checks for it at startup so it is
 *     found there first. Asking for a language this adapter was not configured with is the
 *     caller's mistake and is `InvalidInput`, before anything runs.
 *   - **Bytes that are not the declared image format** are refused before it runs, by
 *     signature, as `UnsupportedFormat`. An image with the right signature that the image
 *     library still cannot decode is `CorruptDocument` (`stream`).
 *   - **A page with no text** is not a failure: it is a `Recognition` with no paragraphs.
 *   - **Deadline.** A large page at high resolution can take tens of seconds; past the
 *     deadline the process is killed and the outcome is `Timeout`.
 *   - **Anything else**, including a report that does not parse, is `EngineFailure`.
 *
 * Tesseract parallelises one page across every core by default. Jobs are already run in
 * parallel by the queue (CON-04, PR-10), and the two together oversubscribe the host and
 * make every job slower, so each run is held to one thread.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createError } from '@misterpdf/core';

import type { EngineAvailability, EngineCall, EngineDescription, EngineOutcome } from '../capabilities/engine.js';
import {
  recognitionRefusal,
  textLayerRefusal,
  type OcrEngine,
  type Recognition,
  type RecognitionLanguage,
  type RecognitionRequest,
  type TextLayerRequest,
} from '../capabilities/ocr-engine.js';
import { completed, engineFailure, failed, guarded, probeVersion, processEnding } from '../process/outcome.js';
import { launch, type Launcher } from '../process/launcher.js';
import { withWorkspace } from '../process/workspace.js';
import { recognitionFromTsv } from './tsv.js';

export const TESSERACT_ENGINE: EngineDescription = Object.freeze({
  capability: 'ocr',
  binary: 'tesseract',
  versions: { minimum: [5, 0], belowMajor: 6 },
  licence: 'Apache-2.0',
  failureModes: [
    { symptom: 'language-data-not-installed', becomes: 'EngineFailure' },
    { symptom: 'language-not-configured', becomes: 'InvalidInput' },
    { symptom: 'image-signature-mismatch', becomes: 'UnsupportedFormat' },
    { symptom: 'image-not-decodable', becomes: 'CorruptDocument' },
    { symptom: 'deadline-passed', becomes: 'Timeout' },
    { symptom: 'report-not-parsable', becomes: 'EngineFailure' },
    { symptom: 'unexplained-exit', becomes: 'EngineFailure' },
  ],
} satisfies EngineDescription);

/** The engine's own name for each language's trained data. */
const LANGUAGE_CODE: Readonly<Record<RecognitionLanguage, string>> = {
  english: 'eng',
  urdu: 'urd',
};

export interface TesseractSettings {
  /**
   * Where the program runs (FR-227). On a server, always a `ContainerLauncher`: the main
   * entry point exports no other.
   */
  readonly launcher: Launcher;
  /** Absolute path to the program (`ENGINE_OCR_BINARY`). */
  readonly executable: string;
  /** Ephemeral directory job workspaces are created under (`API_WORK_DIR`). */
  readonly workRoot: string;
  /** How long one page may take before it is killed (FR-223). */
  readonly timeoutMs: number;
  /** Languages this deployment installed and will read (`ENGINE_OCR_LANGUAGES`). */
  readonly languages: readonly RecognitionLanguage[];
  /**
   * Where the trained data lives, when not where the program was built to look. A path
   * as the program sees it: inside the container, under a container launcher.
   */
  readonly languageDataDirectory?: string;
}

const REPORT_STEM = 'report'; // config-exempt: file name inside the private workspace
const LAYER_STEM = 'layer'; // config-exempt: file name inside the private workspace
const PAGE_LIST = 'pages.txt'; // config-exempt: file name inside the private workspace

/**
 * Progress from what the program prints as it works through a page list: `Page N : <name>`
 * on standard error as it starts each page, counting from zero. So when page N starts, N are
 * finished. Only the number is read; the rest of the line names a file in the workspace, and
 * nothing the program prints is passed on. Reports each count once, in order, and nothing
 * once closed, so a line that arrives as the call resolves is not reported after it.
 */
export function pageCounter(total: number, call: EngineCall): { readonly read: (text: string) => void; readonly close: () => void } {
  let pending = '';
  let reported = 0;
  let open = true;
  return {
    read(text) {
      if (!open || call.onProgress === undefined) return;
      const lines = (pending + text).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const started = /^Page (\d+) : /.exec(line);
        const done = started?.[1] === undefined ? undefined : Number(started[1]);
        if (done === undefined || done <= reported || done > total) continue;
        reported = done;
        call.onProgress({ done, total });
      }
    },
    close() {
      open = false;
    },
  };
}

/** The middle of the pages' resolutions: one figure is all a single run takes. */
function typicalResolution(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 300;
}

export class TesseractOcrEngine implements OcrEngine {
  readonly capability = 'ocr' as const;
  readonly languages: readonly RecognitionLanguage[];

  constructor(private readonly settings: TesseractSettings) {
    this.languages = Object.freeze([...settings.languages]);
  }

  /** Variables the program reads. One thread per run; see the module comment. */
  private get environment(): Readonly<Record<string, string>> {
    return {
      OMP_THREAD_LIMIT: '1',
      ...(this.settings.languageDataDirectory === undefined
        ? {}
        : { TESSDATA_PREFIX: this.settings.languageDataDirectory }),
    };
  }

  availability(call: EngineCall): Promise<EngineAvailability> {
    // In a workspace of its own even for a probe: a container launcher mounts the working
    // directory, and the work root holds every other job's workspace.
    return withWorkspace(this.settings.workRoot, (directory) =>
      this.probe(directory, call),
    ).catch((): EngineAvailability => ({ available: false, reason: 'missing' }));
  }

  private async probe(directory: string, call: EngineCall): Promise<EngineAvailability> {
    const version = await probeVersion(
      {
        launcher: this.settings.launcher,
        executable: this.settings.executable,
        args: ['--version'],
        versions: TESSERACT_ENGINE.versions,
        cwd: directory,
        timeoutMs: this.settings.timeoutMs,
        env: this.environment,
      },
      call,
    );
    if (!version.available) return version;
    // The program can run; check it can read every language it was configured to.
    const listing = await launch(this.settings.launcher, {
      executable: this.settings.executable,
      args: ['--list-langs'],
      cwd: directory,
      timeoutMs: this.settings.timeoutMs,
      signal: call.signal,
      env: this.environment,
    });
    const installed = new Set(`${listing.stdout}\n${listing.stderr}`.split(/\s+/));
    const complete = this.languages.every((language) => installed.has(LANGUAGE_CODE[language]));
    return complete ? version : { available: false, reason: 'missing' };
  }

  recognize(request: RecognitionRequest, call: EngineCall): Promise<EngineOutcome<Recognition>> {
    const refusal = recognitionRefusal(request, this.languages);
    if (refusal !== undefined) return Promise.resolve(failed(refusal));

    return guarded('ocr', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        const input = `page.${request.format}`;
        await writeFile(path.join(directory, input), request.image);

        const result = await launch(this.settings.launcher, {
          executable: this.settings.executable,
          args: [
            input,
            REPORT_STEM,
            '-l',
            request.languages.map((language) => LANGUAGE_CODE[language]).join('+'),
            '--psm',
            // Fully automatic page segmentation: columns, blocks and reading order.
            '3',
            ...(request.dotsPerInch === undefined ? [] : ['--dpi', String(request.dotsPerInch)]),
            'tsv',
          ],
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
          signal: call.signal,
          env: this.environment,
        });

        const ending = processEnding(result, 'ocr', this.settings.timeoutMs);
        if (ending !== undefined) return ending;
        const said = result.stderr.toLowerCase();
        if (result.exitCode !== 0) {
          if (/pixread|cannot be read|unsupported image|read_params_file|image file/.test(said)) {
            return failed(createError('CorruptDocument', { stage: 'stream' }));
          }
          return engineFailure('ocr', result.exitCode);
        }

        let report: string;
        try {
          report = await readFile(path.join(directory, `${REPORT_STEM}.tsv`), 'utf8');
        } catch {
          return engineFailure('ocr', result.exitCode);
        }
        const recognition = recognitionFromTsv(report);
        return recognition === undefined ? engineFailure('ocr', result.exitCode) : completed(recognition);
      }),
    );
  }

  /**
   * One run for every page: Tesseract reads a list of pictures and writes one PDF, a page per
   * picture, holding only the recognised words (`textonly_pdf`), in invisible text.
   *
   * The resolution is the pages' median. Tesseract takes one figure per run, and a PNG
   * carries its own resolution anyway; a JPEG whose stored resolution disagrees with the
   * median is recognised at a slightly wrong size estimate, which costs little, where a run
   * per page would cost a container start per page.
   */
  textLayer(request: TextLayerRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    const refusal = textLayerRefusal(request, this.languages);
    if (refusal !== undefined) return Promise.resolve(failed(refusal));

    return guarded('ocr', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        const names: string[] = [];
        for (const [index, page] of request.pages.entries()) {
          const name = `page-${String(index + 1).padStart(5, '0')}.${page.format}`;
          await writeFile(path.join(directory, name), page.image);
          names.push(name);
        }
        await writeFile(path.join(directory, PAGE_LIST), `${names.join('\n')}\n`);

        const total = request.pages.length;
        const pages = pageCounter(total, call);
        const result = await launch(this.settings.launcher, {
          executable: this.settings.executable,
          args: [
            PAGE_LIST,
            LAYER_STEM,
            '-l',
            request.languages.map((language) => LANGUAGE_CODE[language]).join('+'),
            '--psm',
            '3',
            '--dpi',
            String(typicalResolution(request.pages.map((page) => page.dotsPerInch))),
            '-c',
            'textonly_pdf=1',
            'pdf',
          ],
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
          signal: call.signal,
          env: this.environment,
          onStderr: pages.read,
        });
        pages.close();

        const ending = processEnding(result, 'ocr', this.settings.timeoutMs);
        if (ending !== undefined) return ending;
        if (result.exitCode !== 0) {
          if (/pixread|cannot be read|unsupported image|image file/.test(result.stderr.toLowerCase())) {
            return failed(createError('CorruptDocument', { stage: 'stream' }));
          }
          return engineFailure('ocr', result.exitCode);
        }
        try {
          const layer = new Uint8Array(await readFile(path.join(directory, `${LAYER_STEM}.pdf`)));
          call.onProgress?.({ done: total, total });
          return completed(layer);
        } catch {
          return engineFailure('ocr', result.exitCode);
        }
      }),
    );
  }
}
