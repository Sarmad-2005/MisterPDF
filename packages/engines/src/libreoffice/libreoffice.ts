/**
 * `DocumentConverter` over LibreOffice, run headless.
 *
 * ## The binary
 *
 * `soffice`, from LibreOffice (packaged as `libreoffice` on Debian and Ubuntu, and as the
 * LibreOffice application on macOS, where the program is inside the bundle). MPL-2.0, with
 * some components also offered under LGPL-3.0-or-later — neither is network copyleft, and
 * the program is run as a separate process rather than linked, so CON-03 is not engaged.
 * SRS Appendix C records it as the candidate for FR-201 to FR-206. Written against
 * **7.4 to 26.x**: the year-numbered releases (24.2 onwards) kept the command line this
 * adapter uses, and `belowMajor` bounds it so a release that changes it is noticed at
 * startup rather than in a user's job. 26.8 is what the engines image installs, and the
 * suite passes against it there.
 *
 * ## What it converts, and what it does not
 *
 * Every office format to PDF (FR-202, FR-204, FR-206), and PDF to Word and to PowerPoint
 * (FR-201, FR-205) through LibreOffice's PDF import, which places each piece of text in a
 * frame where it sat on the page: faithful to look at, awkward to edit.
 *
 * **PDF to spreadsheet (FR-203) is not offered.** LibreOffice cannot open a PDF as a
 * spreadsheet at all; a PDF imports into its drawing component, which exports drawings.
 * FR-203 needs table detection over the text layer, which is a different capability, and
 * this adapter refuses the direction with `UnsupportedFormat` rather than producing a
 * spreadsheet with one picture in it. This is a capability gap, not a licensing one.
 *
 * ## Known failure modes, and what each becomes
 *
 *   - **Encrypted input.** LibreOffice cannot be given a password without a dialog, and
 *     headless there is nobody to answer it. Encryption is detected before it runs — a PDF
 *     with an `/Encrypt` entry, or an Office Open XML file that is really a compound
 *     document, which is what Office makes of a password-protected one — and refused as
 *     `PasswordRequired`. The user can remove the password with Unlock and try again.
 *   - **A document it cannot open.** LibreOffice prints `source file could not be loaded`
 *     and, frequently, exits 0 regardless. The adapter therefore decides success by whether
 *     the output file exists and is not empty, never by exit status alone, and an absent
 *     output after that message is `CorruptDocument` (`header`).
 *   - **A request outside `conversions`** is `UnsupportedFormat`, before anything runs.
 *   - **Deadline.** The process group is killed — `soffice` forks `soffice.bin`, and killing
 *     only the parent leaves the worker running — and the outcome is `Timeout`.
 *   - **Anything else** is `EngineFailure` with the exit status.
 *
 * Two things that are not failures and that a caller must still know:
 *
 *   - **It names itself in what it writes.** A PDF's `/Producer` and an Office file's
 *     application properties say LibreOffice. FR-801 forbids that reaching the user. For a
 *     PDF, the server tool that calls this owes the same scrub the client tools apply
 *     (FR-121), through the PDF structure engine. For an office file, the adapter does it
 *     before returning (`office/package.ts`). LibreOffice also names a theme's colour
 *     scheme after itself, drops the PDF's title and author, and timestamps every entry
 *     with the moment of conversion. The rewrite undoes all of that and writes the core
 *     properties from `request.properties` (FR-800, FR-802).
 *   - **It renders with the fonts the host has.** A document in a font that is not
 *     installed is drawn in a substitute, silently; Urdu without a Nastaliq face installed
 *     is drawn in the wrong script style. That is a deployment requirement, not something
 *     the adapter can detect.
 *
 * Each job gets its own LibreOffice profile inside its workspace. Two conversions sharing a
 * profile contend for its lock and one of them fails, and a profile that outlives a job is
 * a place a previous document's recovery data can be left behind.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createError } from '@misterpdf/core';

import {
  conversionRefusal,
  OFFICE_FORMATS,
  type Conversion,
  type ConversionRequest,
  type DocumentConverter,
} from '../capabilities/document-converter.js';
import type { EngineAvailability, EngineCall, EngineDescription, EngineOutcome } from '../capabilities/engine.js';
import { completed, engineFailure, failed, guarded, probeVersion, processEnding } from '../process/outcome.js';
import { launch, type Launcher } from '../process/launcher.js';
import { withWorkspace } from '../process/workspace.js';
import { NO_PROPERTIES } from '../capabilities/document-properties.js';
import { rewritePackage } from '../office/package.js';

export const LIBREOFFICE_ENGINE: EngineDescription = Object.freeze({
  capability: 'office-conversion',
  binary: 'soffice',
  versions: { minimum: [7, 4], belowMajor: 27 },
  licence: 'MPL-2.0',
  failureModes: [
    { symptom: 'encrypted-input', becomes: 'PasswordRequired' },
    { symptom: 'source-could-not-be-loaded', becomes: 'CorruptDocument' },
    { symptom: 'direction-not-offered', becomes: 'UnsupportedFormat' },
    { symptom: 'deadline-passed', becomes: 'Timeout' },
    { symptom: 'no-output-written', becomes: 'EngineFailure' },
    { symptom: 'unexplained-exit', becomes: 'EngineFailure' },
  ],
} satisfies EngineDescription);

export interface LibreOfficeSettings {
  /**
   * Where the program runs (FR-227). On a server, always a `ContainerLauncher`: the main
   * entry point exports no other.
   */
  readonly launcher: Launcher;
  /** Absolute path to `soffice` (`ENGINE_OFFICE_BINARY`). */
  readonly executable: string;
  /** Ephemeral directory job workspaces are created under (`API_WORK_DIR`). */
  readonly workRoot: string;
  /** How long one conversion may run before it is killed (FR-223). */
  readonly timeoutMs: number;
}

/** Every direction this adapter converts. FR-203, PDF to spreadsheet, is absent: see above. */
export const LIBREOFFICE_CONVERSIONS: readonly Conversion[] = Object.freeze([
  ...OFFICE_FORMATS.map((from): Conversion => ({ from, to: 'pdf' })),
  { from: 'pdf', to: 'docx' },
  { from: 'pdf', to: 'pptx' },
  // FR-201's second half: the layout engine's reflowed HTML, imported as a Word document.
  { from: 'html', to: 'docx' },
]);

/**
 * How LibreOffice is told what to produce. The part after the colon is the export filter's
 * name, which is LibreOffice's own vocabulary and appears nowhere outside this adapter.
 */
const EXPORT_FILTER: Readonly<Partial<Record<Conversion['to'], string>>> = {
  pdf: 'pdf',
  docx: 'docx:MS Word 2007 XML',
  pptx: 'pptx:Impress MS PowerPoint 2007 XML',
};

/**
 * How LibreOffice is told to read the input, where its own detection is not enough.
 *
 * A PDF opens in the drawing component unless told otherwise, and a drawing cannot be
 * exported as a word-processing document. Plain text and CSV are read as UTF-8: detection
 * guesses a legacy code page for short files, and an Urdu text file read as Windows-1252
 * converts without error into a page of nonsense.
 */
function importFilter(conversion: Conversion): string | undefined {
  if (conversion.from === 'pdf') {
    return conversion.to === 'pptx' ? 'impress_pdf_import' : 'writer_pdf_import';
  }
  // The filter's name, then its options: UTF-8, line-feed line ends.
  if (conversion.from === 'txt') return ['Text (encoded)', 'UTF8,LF,,,'].join(':');
  // Comma-separated, double-quoted, UTF-8 (character set 76), starting at line 1.
  if (conversion.from === 'csv') return 'CSV:44,34,76,1';
  // HTML opens in the web-page editor unless told otherwise, whose Word export keeps web
  // layout; Writer's own HTML import makes an ordinary document of it.
  if (conversion.from === 'html') return 'HTML (StarWriter)';
  return undefined;
}

const INPUT_STEM = 'document'; // config-exempt: file name inside the private workspace

/** What LibreOffice calls things after itself in a package it writes, such as a theme's colour scheme. */
const ENGINE_NAMES = ['LibreOffice'] as const; // config-exempt: the program's own name, as it stamps it

export class LibreOfficeConverter implements DocumentConverter {
  readonly capability = 'office-conversion' as const;
  readonly conversions = LIBREOFFICE_CONVERSIONS;

  constructor(private readonly settings: LibreOfficeSettings) {}

  availability(call: EngineCall): Promise<EngineAvailability> {
    return withWorkspace(this.settings.workRoot, (directory) =>
      probeVersion(
        {
          launcher: this.settings.launcher,
          executable: this.settings.executable,
          args: [this.profileArgument(directory), '--version'],
          versions: LIBREOFFICE_ENGINE.versions,
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
        },
        call,
      ),
    ).catch((): EngineAvailability => ({ available: false, reason: 'missing' }));
  }

  convert(request: ConversionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    const { conversion } = request;
    const refusal = conversionRefusal(this, request);
    if (refusal !== undefined) return Promise.resolve(failed(refusal));
    const exportFilter = EXPORT_FILTER[conversion.to];
    if (exportFilter === undefined) return Promise.resolve(engineFailure('office-conversion', null));

    return guarded('office-conversion', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        const input = `${INPUT_STEM}.${conversion.from}`;
        const outDirectory = path.join(directory, 'out');
        await writeFile(path.join(directory, input), request.document);

        const filter = importFilter(conversion);
        const result = await launch(this.settings.launcher, {
          executable: this.settings.executable,
          args: [
            this.profileArgument(directory),
            '--headless',
            '--invisible',
            '--nocrashreport',
            '--nodefault',
            '--nofirststartwizard',
            '--nolockcheck',
            '--nologo',
            '--norestore',
            ...(filter === undefined ? [] : [`--infilter=${filter}`]),
            '--convert-to',
            exportFilter,
            '--outdir',
            outDirectory,
            input,
          ],
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
          signal: call.signal,
        });

        const ending = processEnding(result, 'office-conversion', this.settings.timeoutMs);
        if (ending !== undefined) return ending;

        try {
          const output = await readFile(path.join(outDirectory, `${INPUT_STEM}.${conversion.to}`));
          if (output.length > 0) return this.delivered(new Uint8Array(output), request);
        } catch {
          // Absent: decided below by what LibreOffice said.
        }
        const said = `${result.stdout}\n${result.stderr}`.toLowerCase();
        return said.includes('could not be loaded')
          ? failed(createError('CorruptDocument', { stage: 'header' }))
          : engineFailure('office-conversion', result.exitCode);
      }),
    );
  }

  /**
   * The output as the user may have it. A PDF is returned as written, for the caller's
   * structure engine to clean. An office package is rewritten here, and one that cannot be
   * rewritten is a failure, never delivered with the stamp still in it.
   */
  private delivered(output: Uint8Array, request: ConversionRequest): EngineOutcome<Uint8Array> {
    if (request.conversion.to === 'pdf') return completed(output);
    const clean = rewritePackage(output, { properties: request.properties ?? NO_PROPERTIES, engineNames: ENGINE_NAMES });
    return clean === undefined ? engineFailure('office-conversion', null) : completed(clean);
  }

  /**
   * A profile private to this job. LibreOffice takes it as a `file:` URL, and it is created
   * on first use inside the workspace, so it goes when the workspace does.
   */
  private profileArgument(directory: string): string {
    return `-env:UserInstallation=${pathToFileURL(path.join(directory, 'profile')).href}`;
  }
}
