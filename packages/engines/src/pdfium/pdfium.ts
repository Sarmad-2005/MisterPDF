/**
 * `PageRasterizer` over PDFium.
 *
 * ## The binary
 *
 * `misterpdf-pages`, the program in `docker/engines/pages.py`: a few lines of Python over
 * pypdfium2 (Apache-2.0 / BSD-3-Clause), which carries PDFium (BSD-3-Clause), the PDF engine
 * Chromium draws PDFs with. It is installed into the engines image and is not expected on a
 * developer's machine. Written against **pypdfium2 5.x**, whose Python interface is what
 * the program calls, and whose version it reports first.
 *
 * PDFium is what reads the formats qpdf does not decode: CCITT fax, JBIG2, JPEG 2000, and
 * pictures whose palette or decode array changes what their samples mean. It decodes them
 * by drawing the page, which is also what makes the result right: the page as a reader shows
 * it, not the samples as stored.
 *
 * ## Known failure modes, and what each becomes
 *
 *   - **A request that names no page, a page twice, or an unreasonable resolution** is
 *     refused before anything runs, as `InvalidInput`.
 *   - **A page whose picture would exceed the byte limit** is refused by the program before
 *     it draws anything (exit 4), as `UnsupportedFormat` (`expands-beyond-limit`).
 *   - **A document PDFium cannot open** (exit 2) is `CorruptDocument` (`header`); one that
 *     needs a password (exit 3) is `PasswordRequired`.
 *   - **A page the document does not have** (exit 5) is `InvalidInput` (`page-selection`).
 *   - **Deadline.** The process is killed and the outcome is `Timeout`.
 *   - **Anything else**, including a result that does not describe every page asked for, is
 *     `EngineFailure`.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createError } from '@misterpdf/core';

import type { EngineAvailability, EngineCall, EngineDescription, EngineOutcome } from '../capabilities/engine.js';
import { rasterRefusal, type PageImage, type PageRasterizer, type RasterRequest } from '../capabilities/page-rasterizer.js';
import { pngOf } from '../images/png.js';
import { completed, engineFailure, failed, guarded, probeVersion, processEnding } from '../process/outcome.js';
import { launch, type Launcher } from '../process/launcher.js';
import { withWorkspace } from '../process/workspace.js';

export const PDFIUM_ENGINE: EngineDescription = Object.freeze({
  capability: 'rasterize',
  binary: 'misterpdf-pages',
  versions: { minimum: [5, 0], belowMajor: 6 },
  licence: 'BSD-3-Clause',
  failureModes: [
    { symptom: 'request-not-drawable', becomes: 'InvalidInput' },
    { symptom: 'page-beyond-byte-limit', becomes: 'UnsupportedFormat' },
    { symptom: 'document-not-openable', becomes: 'CorruptDocument' },
    { symptom: 'password-needed', becomes: 'PasswordRequired' },
    { symptom: 'deadline-passed', becomes: 'Timeout' },
    { symptom: 'result-incomplete', becomes: 'EngineFailure' },
    { symptom: 'unexplained-exit', becomes: 'EngineFailure' },
  ],
} satisfies EngineDescription);

export interface PdfiumSettings {
  /** Where the program runs (FR-227). On a server, always a `ContainerLauncher`. */
  readonly launcher: Launcher;
  /** Absolute path to the program (`ENGINE_RASTERIZE_BINARY`). */
  readonly executable: string;
  /** Ephemeral directory job workspaces are created under (`API_WORK_DIR`). */
  readonly workRoot: string;
  /** How long one request may run before it is killed (FR-223). */
  readonly timeoutMs: number;
  /** The most bytes one drawn page may take (`API_MAX_DECOMPRESSED_MB`, SEC-04). */
  readonly maxPageBytes: number;
}

const INPUT = 'document.pdf'; // config-exempt: file name inside the private workspace
const REQUEST = 'request.json'; // config-exempt: file name inside the private workspace
const RESULT = 'result.json'; // config-exempt: file name inside the private workspace

/** What the program's exit statuses mean; see `docker/engines/pages.py`. */
const EXIT = { drawn: 0, unopenable: 2, password: 3, tooLarge: 4, noSuchPage: 5 } as const; // config-exempt: the program's own protocol

type Dictionary = Readonly<Record<string, unknown>>;
const isDictionary = (value: unknown): value is Dictionary => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The program's account of one page it drew. */
function drawnSize(entry: unknown): { page: number; width: number; height: number } | undefined {
  if (!isDictionary(entry)) return undefined;
  const { page, width, height } = entry;
  const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;
  return whole(page) && whole(width) && whole(height) ? { page, width, height } : undefined;
}

export class PdfiumRasterizer implements PageRasterizer {
  readonly capability = 'rasterize' as const;

  constructor(private readonly settings: PdfiumSettings) {}

  availability(call: EngineCall): Promise<EngineAvailability> {
    return withWorkspace(this.settings.workRoot, (directory) =>
      probeVersion(
        {
          launcher: this.settings.launcher,
          executable: this.settings.executable,
          args: ['--version'],
          versions: PDFIUM_ENGINE.versions,
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
        },
        call,
      ),
    ).catch((): EngineAvailability => ({ available: false, reason: 'missing' }));
  }

  renderPages(request: RasterRequest, call: EngineCall): Promise<EngineOutcome<readonly PageImage[]>> {
    const refusal = rasterRefusal(request);
    if (refusal !== undefined) return Promise.resolve(failed(refusal));

    return guarded('rasterize', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), request.document);
        const pages = request.pages.map(({ pageNumber, dotsPerInch }) => ({ page: pageNumber, dpi: dotsPerInch }));
        await writeFile(path.join(directory, REQUEST), JSON.stringify({ pages, maxBytes: this.settings.maxPageBytes }));

        const result = await launch(this.settings.launcher, {
          executable: this.settings.executable,
          args: [INPUT, REQUEST],
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
          signal: call.signal,
        });
        const ending = processEnding(result, 'rasterize', this.settings.timeoutMs);
        if (ending !== undefined) return ending;
        switch (result.exitCode) {
          case EXIT.drawn:
            break;
          case EXIT.unopenable:
            return failed(createError('CorruptDocument', { stage: 'header' }));
          case EXIT.password:
            return failed(createError('PasswordRequired', {}));
          case EXIT.tooLarge:
            return failed(createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'expands-beyond-limit' }));
          case EXIT.noSuchPage:
            return failed(createError('InvalidInput', { expectation: 'page-selection' }));
          default:
            return engineFailure('rasterize', result.exitCode);
        }

        let described: unknown;
        try {
          described = JSON.parse(await readFile(path.join(directory, RESULT), 'utf8'));
        } catch {
          return engineFailure('rasterize', result.exitCode);
        }
        const entries = isDictionary(described) && Array.isArray(described['pages']) ? (described['pages'] as readonly unknown[]).map(drawnSize) : [];
        const images: PageImage[] = [];
        for (const [index, wanted] of request.pages.entries()) {
          const size = entries[index];
          if (size?.page !== wanted.pageNumber) return engineFailure('rasterize', result.exitCode);
          let grey: Uint8Array;
          try {
            grey = new Uint8Array(await readFile(path.join(directory, `page-${String(size.page)}.grey`)));
          } catch {
            return engineFailure('rasterize', result.exitCode);
          }
          const image = pngOf(grey, size.width, size.height, { kind: 'pixels', channels: 1, bitsPerComponent: 8 }, wanted.dotsPerInch);
          if (image === undefined) return engineFailure('rasterize', result.exitCode);
          images.push({ ...wanted, image, format: 'png', widthPx: size.width, heightPx: size.height });
        }
        return completed(images);
      }),
    );
  }
}
