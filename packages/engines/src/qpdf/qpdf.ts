/**
 * `PdfStructureTool` over the qpdf command-line program.
 *
 * ## The binary
 *
 * `qpdf`, from the qpdf project (packaged as `qpdf` by every major distribution and by
 * Homebrew). Apache-2.0 since 7.0. Written against **11.7 to 12.x**: the adapter relies on
 * the `--encrypt` block's named options (`--user-password=`, `--bits=`), which arrived in
 * 11.7, and on reading its whole argument list from a file with `@file`. An earlier 11.x
 * reports the named options as a usage error (exit 2) — which is how running the suite in
 * the engines image, then on Debian bookworm's 11.3, found that this once said 11.0.
 *
 * This is the server-side counterpart of the client tier's qpdf-wasm (FR-116, FR-117):
 * same engine, same licence, reached through a spawn rather than a WebAssembly module, so
 * a programmatic caller (FR-601) gets the result the browser would have produced.
 *
 * ## Known failure modes, and what each becomes
 *
 *   - **Wrong or missing password.** qpdf reports `invalid password` for both. Which one it
 *     was is decided by whether a password was supplied: `PasswordRequired` if not,
 *     `PasswordIncorrect` if so. Encrypting or linearizing a document that is already
 *     encrypted fails the same way, as `PasswordRequired` — it has to be unlocked first.
 *   - **Not a PDF, or damaged past recovery.** qpdf repairs what it can silently and exits
 *     3 (warnings) when it did; that is success. When it cannot, it exits 2, and what it
 *     names decides the stage: the header, the cross-reference table or trailer, the page
 *     tree, or a stream. All `CorruptDocument`.
 *   - **A password with a line break or NUL** cannot be expressed in the argument file and
 *     is refused before qpdf runs, as `InvalidInput` (`text-value`). An empty permissions
 *     password is refused the same way: qpdf itself refuses AES-256 with one unless told the
 *     result may be insecure, and this adapter never tells it that.
 *   - **Deadline.** The process group is killed and the outcome is `Timeout`.
 *   - **Anything else** — a crash, an exit status nothing above explains, an output file
 *     that was not written — is `EngineFailure` with qpdf's exit status.
 *
 * Passwords never appear on a command line, where any user on the host can read them in a
 * process listing. They are written, with the rest of the arguments, to a file in the job's
 * private directory, which qpdf reads with `@file` and the workspace removes afterwards.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createError, type CorruptionStage, type ToolError } from '@misterpdf/core';

import type { EngineAvailability, EngineCall, EngineDescription, EngineOutcome } from '../capabilities/engine.js';
import {
  decryptionRefusal,
  encryptionRefusal,
  type DecryptionRequest,
  type DocumentPermissions,
  type EncryptionRequest,
  PROVENANCE_ENTRIES,
  STANDARD_TRAILER_ENTRIES,
  type PageRotation,
  type PdfStructureTool,
  type ScannedDocument,
  type ScannedPage,
  type ScanPlacement,
  type StructureRequest,
  type OverlayRequest,
} from '../capabilities/pdf-structure-tool.js';
import { NO_PROPERTIES, propertiesFromInformation, type DocumentProperties } from '../capabilities/document-properties.js';
import { completed, engineFailure, failed, guarded, probeVersion, processEnding } from '../process/outcome.js';
import { launch, type Launcher } from '../process/launcher.js';
import type { RunResult } from '../process/run.js';
import { withWorkspace } from '../process/workspace.js';
import { pngOf } from '../images/png.js';
import { dotsPerInchOf, fillsBox, objectNumber, placementOf, planScan } from './scan.js';

export const QPDF_ENGINE: EngineDescription = Object.freeze({
  capability: 'pdf-structure',
  binary: 'qpdf',
  versions: { minimum: [11, 7], belowMajor: 13 },
  licence: 'Apache-2.0',
  failureModes: [
    { symptom: 'invalid-password-none-supplied', becomes: 'PasswordRequired' },
    { symptom: 'invalid-password-supplied', becomes: 'PasswordIncorrect' },
    { symptom: 'already-encrypted-input', becomes: 'PasswordRequired' },
    { symptom: 'password-not-expressible', becomes: 'InvalidInput' },
    { symptom: 'no-pdf-header', becomes: 'CorruptDocument' },
    { symptom: 'unrecoverable-cross-reference', becomes: 'CorruptDocument' },
    { symptom: 'broken-page-tree', becomes: 'CorruptDocument' },
    { symptom: 'unreadable-stream', becomes: 'CorruptDocument' },
    { symptom: 'deadline-passed', becomes: 'Timeout' },
    { symptom: 'unexplained-exit', becomes: 'EngineFailure' },
  ],
} satisfies EngineDescription);

/** Where the adapter finds qpdf, where it works, and how long it waits. From configuration. */
export interface QpdfSettings {
  /**
   * Where the program runs (FR-227). On a server, always a `ContainerLauncher`: the main
   * entry point exports no other.
   */
  readonly launcher: Launcher;
  /** Absolute path to the program (`ENGINE_PDF_STRUCTURE_BINARY`). */
  readonly executable: string;
  /** Ephemeral directory job workspaces are created under (`API_WORK_DIR`). */
  readonly workRoot: string;
  /** How long one operation may run before it is killed (FR-223). */
  readonly timeoutMs: number;
}

/** qpdf's documented exit statuses. */
const EXIT_SUCCESS = 0; // config-exempt: qpdf exit status, documented by the program
const EXIT_WARNINGS = 3; // config-exempt: qpdf exit status — succeeded, with warnings

const INPUT = 'document.pdf'; // config-exempt: file name inside the private workspace
const OUTPUT = 'result.pdf'; // config-exempt: file name inside the private workspace
const REWRITTEN = 'rewritten.pdf'; // config-exempt: file name inside the private workspace
const ARGUMENTS = 'arguments'; // config-exempt: file name inside the private workspace
const PATCH = 'patch.json'; // config-exempt: file name inside the private workspace
const LAYOUT = 'layout.json'; // config-exempt: file name inside the private workspace
const STREAM_PREFIX = 'stream'; // config-exempt: prefix of extracted stream files inside the private workspace
const LAYER = 'layer.pdf'; // config-exempt: file name inside the private workspace
const UPRIGHT = 'upright.pdf'; // config-exempt: file name inside the private workspace
const OVERLAID = 'overlaid.pdf'; // config-exempt: file name inside the private workspace

/** qpdf's JSON view of a document, version 2: a header, then objects keyed `obj:N G R`. */
const JSON_VERSION = '2'; // config-exempt: qpdf JSON format version the adapter reads and writes
const TEXT_STRING = 'u:'; // config-exempt: qpdf JSON v2's prefix for a decoded text string

type Dictionary = Readonly<Record<string, unknown>>;

const isDictionary = (value: unknown): value is Dictionary =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The `qpdf` section of a JSON dump: its header, and its objects. Undefined if it is not one. */
function sectionOf(stdout: string): { readonly header: Dictionary; readonly objects: Dictionary } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const section = isDictionary(parsed) ? parsed['qpdf'] : undefined;
  if (!Array.isArray(section)) return undefined;
  const [header, objects] = section as readonly unknown[];
  return isDictionary(header) && isDictionary(objects) ? { header, objects } : undefined;
}

/** The dictionary value of one object in a JSON dump, by its key (`trailer`, `obj:5 0 R`). */
function valueOf(objects: Dictionary, key: string): Dictionary | undefined {
  const object = objects[key];
  const value = isDictionary(object) ? object['value'] : undefined;
  return isDictionary(value) ? value : undefined;
}

const reference = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\d+ \d+ R$/.test(value) ? value : undefined;

const without = (dictionary: Dictionary, keys: readonly string[]): Dictionary =>
  Object.fromEntries(Object.entries(dictionary).filter(([key]) => !keys.includes(key)));

const yesNo = (value: boolean): string => (value ? 'y' : 'n');

/** The `--encrypt` block for a set of permissions, in qpdf's AES-256 vocabulary. */
function permissionArguments(permissions: DocumentPermissions): readonly string[] {
  const printing = { none: 'none', 'low-resolution': 'low', full: 'full' }[permissions.printing];
  return [
    `--print=${printing}`,
    `--modify-other=${yesNo(permissions.changing)}`,
    `--extract=${yesNo(permissions.copying)}`,
    `--annotate=${yesNo(permissions.annotating)}`,
    `--form=${yesNo(permissions.fillingForms)}`,
    `--assemble=${yesNo(permissions.assembling)}`,
  ];
}

/** Which part of the file qpdf could not read, from what it said about it. */
function corruptionStage(diagnostic: string): CorruptionStage | undefined {
  if (/can't find pdf header|not a pdf file/.test(diagnostic)) return 'header';
  if (/trailer|xref|cross-reference/.test(diagnostic)) return 'cross-reference-table';
  if (/\/pages|page tree|pages tree/.test(diagnostic)) return 'page-tree';
  if (/stream/.test(diagnostic)) return 'stream';
  return undefined;
}

/** What qpdf's diagnostics say went wrong, if it is something the taxonomy names. */
export function classifyQpdfFailure(stderr: string, passwordSupplied: boolean): ToolError | undefined {
  const diagnostic = stderr.toLowerCase();
  if (diagnostic.includes('invalid password')) {
    return passwordSupplied ? createError('PasswordIncorrect', {}) : createError('PasswordRequired', {});
  }
  const stage = corruptionStage(diagnostic);
  return stage === undefined ? undefined : createError('CorruptDocument', { stage });
}

export class QpdfStructureTool implements PdfStructureTool {
  readonly capability = 'pdf-structure' as const;

  constructor(private readonly settings: QpdfSettings) {}

  availability(call: EngineCall): Promise<EngineAvailability> {
    // In a workspace of its own even for a probe: a container launcher mounts the working
    // directory, and the work root holds every other job's workspace.
    return withWorkspace(this.settings.workRoot, (directory) =>
      probeVersion(
        {
          launcher: this.settings.launcher,
          executable: this.settings.executable,
          args: ['--version'],
          versions: QPDF_ENGINE.versions,
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
        },
        call,
      ),
    ).catch((): EngineAvailability => ({ available: false, reason: 'missing' }));
  }

  encrypt(request: EncryptionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    const refusal = encryptionRefusal(request);
    if (refusal !== undefined) return Promise.resolve(failed(refusal));
    return this.transform(
      request.document,
      [
        INPUT,
        '--encrypt',
        `--user-password=${request.openPassword}`,
        `--owner-password=${request.permissionsPassword}`,
        '--bits=256',
        ...permissionArguments(request.permissions),
        '--',
        OUTPUT,
      ],
      false,
      call,
    );
  }

  decrypt(request: DecryptionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    const refusal = decryptionRefusal(request);
    if (refusal !== undefined) return Promise.resolve(failed(refusal));
    const supplied = request.password.length > 0;
    return this.transform(
      request.document,
      [...(supplied ? [`--password=${request.password}`] : []), '--decrypt', INPUT, OUTPUT],
      supplied,
      call,
    );
  }

  /**
   * qpdf rebuilds a damaged cross-reference table whenever it reads a file, so a rewrite is
   * the repair. One case needs a second run: when the file had no trailer left to find, qpdf
   * reconstructs one holding only `/Root`, and its writer fills in `/Size` only where the
   * trailer already had one. The file it writes then reads as damaged in its turn, so the
   * trailer is read back and, lacking `/Size`, given one for the writer to set correctly.
   */
  repair(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return guarded('pdf-structure', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), request.document);
        const rewritten = await this.qpdf(directory, [INPUT, REWRITTEN], call);
        if (rewritten.ending !== undefined) return rewritten.ending;
        if (rewritten.result.exitCode !== EXIT_SUCCESS && rewritten.result.exitCode !== EXIT_WARNINGS) return this.failure(rewritten.result);

        const read = await this.qpdf(directory, [`--json=${JSON_VERSION}`, '--json-key=qpdf', '--json-object=trailer', REWRITTEN], call);
        if (read.ending !== undefined) return read.ending;
        const dump = read.result.exitCode === EXIT_SUCCESS || read.result.exitCode === EXIT_WARNINGS ? sectionOf(read.result.stdout) : undefined;
        const trailer = dump === undefined ? undefined : valueOf(dump.objects, 'trailer');
        if (dump === undefined || trailer === undefined) return engineFailure('pdf-structure', read.result.exitCode);
        if ('/Size' in trailer) return completed(new Uint8Array(await readFile(path.join(directory, REWRITTEN))));

        // Any number: the writer replaces it with the real count.
        await writeFile(path.join(directory, PATCH), JSON.stringify({ qpdf: [dump.header, { trailer: { value: { ...trailer, '/Size': 1 } } }] }));
        const patched = await this.qpdf(directory, [REWRITTEN, `--update-from-json=${PATCH}`, OUTPUT], call);
        if (patched.ending !== undefined) return patched.ending;
        if (patched.result.exitCode !== EXIT_SUCCESS && patched.result.exitCode !== EXIT_WARNINGS) return this.failure(patched.result);
        try {
          return completed(new Uint8Array(await readFile(path.join(directory, OUTPUT))));
        } catch {
          return engineFailure('pdf-structure', patched.result.exitCode);
        }
      }),
    );
  }

  linearize(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return this.transform(request.document, ['--linearize', INPUT, OUTPUT], false, call);
  }

  /**
   * Three runs of qpdf in one workspace: read the trailer, read the catalog and the
   * information dictionary it names, then write the document back with a patch that drops
   * the provenance entries (see `PdfStructureTool.removeProvenance`). The dictionaries are
   * read and rewritten as qpdf's JSON, so each value is copied through untouched rather
   * than decoded and re-encoded here.
   */
  removeProvenance(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return guarded('pdf-structure', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), request.document);
        const inspect = (objects: readonly string[]) =>
          this.qpdf(directory, [`--json=${JSON_VERSION}`, '--json-key=qpdf', ...objects.map((o) => `--json-object=${o}`), INPUT], call);

        const first = await inspect(['trailer']);
        const trailerDump = first.result.exitCode === EXIT_SUCCESS ? sectionOf(first.result.stdout) : undefined;
        if (trailerDump === undefined) return first.ending ?? this.failure(first.result);
        const trailer = valueOf(trailerDump.objects, 'trailer');
        const root = reference(trailer?.['/Root']);
        if (trailer === undefined || root === undefined) return failed(createError('CorruptDocument', { stage: 'cross-reference-table' }));
        const info = reference(trailer['/Info']);

        const second = await inspect(info === undefined ? [root] : [root, info]);
        const dump = second.result.exitCode === EXIT_SUCCESS ? sectionOf(second.result.stdout) : undefined;
        if (dump === undefined) return second.ending ?? this.failure(second.result);
        const catalog = valueOf(dump.objects, `obj:${root}`);
        if (catalog === undefined) return failed(createError('CorruptDocument', { stage: 'cross-reference-table' }));
        const information = info === undefined ? undefined : valueOf(dump.objects, `obj:${info}`);

        const keptTrailer = Object.fromEntries(
          Object.entries(trailer).filter(([key]) => (STANDARD_TRAILER_ENTRIES as readonly string[]).includes(key)),
        );
        const patch: Record<string, unknown> = {
          trailer: { value: keptTrailer },
          [`obj:${root}`]: { value: without(catalog, ['/Metadata']) },
        };
        if (info !== undefined && information !== undefined) {
          patch[`obj:${info}`] = { value: without(information, PROVENANCE_ENTRIES) };
        }
        await writeFile(path.join(directory, PATCH), JSON.stringify({ qpdf: [dump.header, patch] }));

        const written = await this.qpdf(directory, [INPUT, `--update-from-json=${PATCH}`, OUTPUT], call);
        if (written.ending !== undefined) return written.ending;
        if (written.result.exitCode !== EXIT_SUCCESS && written.result.exitCode !== EXIT_WARNINGS) return this.failure(written.result);
        try {
          return completed(new Uint8Array(await readFile(path.join(directory, OUTPUT))));
        } catch {
          return engineFailure('pdf-structure', written.result.exitCode);
        }
      }),
    );
  }


  /**
   * Two readings as qpdf's JSON: the trailer, to find the information dictionary, then the
   * dictionary itself. qpdf writes a text string as `u:` and its text, already decoded from
   * PDFDocEncoding or UTF-16. Anything else, such as `b:` for a string that is not text, is
   * not a property a person wrote, and is left out.
   */
  information(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<DocumentProperties>> {
    return guarded('pdf-structure', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), request.document);
        const inspect = (objects: readonly string[]) =>
          this.qpdf(directory, [`--json=${JSON_VERSION}`, '--json-key=qpdf', ...objects.map((o) => `--json-object=${o}`), INPUT], call);

        const first = await inspect(['trailer']);
        const trailerDump = first.result.exitCode === EXIT_SUCCESS || first.result.exitCode === EXIT_WARNINGS ? sectionOf(first.result.stdout) : undefined;
        if (trailerDump === undefined) return first.ending ?? this.failure(first.result);
        const trailer = valueOf(trailerDump.objects, 'trailer');
        if (trailer === undefined) return failed(createError('CorruptDocument', { stage: 'cross-reference-table' }));
        const info = reference(trailer['/Info']);
        if (info === undefined) return completed(NO_PROPERTIES);

        const second = await inspect([info]);
        const dump = second.result.exitCode === EXIT_SUCCESS || second.result.exitCode === EXIT_WARNINGS ? sectionOf(second.result.stdout) : undefined;
        if (dump === undefined) return second.ending ?? this.failure(second.result);
        const dictionary = valueOf(dump.objects, `obj:${info}`) ?? {};
        const text = Object.fromEntries(
          Object.entries(dictionary).flatMap(([key, value]) =>
            typeof value === 'string' && value.startsWith(TEXT_STRING) ? [[key, value.slice(TEXT_STRING.length)]] : [],
          ),
        );
        return completed(propertiesFromInformation(text));
      }),
    );
  }

  /**
   * Three readings of the document, none of which writes one: its layout as qpdf's JSON, to a
   * file rather than to standard output, which is only kept to its first 64KB; then the content
   * streams and pictures of the pages that look like scans, each to a file of its own named by
   * its object number; then, here, which of those pictures actually fills its page.
   *
   * Content streams are extracted decoded ("generalized": Flate and the like), pictures too —
   * which leaves a JPEG as the JPEG it was, since DCT is not a generalized filter.
   */
  scannedPages(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<ScannedDocument>> {
    return guarded('pdf-structure', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), request.document);
        const layout = await this.qpdf(directory, [INPUT, LAYOUT, `--json-output=${JSON_VERSION}`, '--json-stream-data=none'], call);
        if (layout.ending !== undefined) return layout.ending;
        if (layout.result.exitCode !== EXIT_SUCCESS && layout.result.exitCode !== EXIT_WARNINGS) return this.failure(layout.result);
        let plan;
        try {
          plan = planScan(JSON.parse(await readFile(path.join(directory, LAYOUT), 'utf8')));
        } catch {
          plan = undefined;
        }
        if (plan === undefined) return failed(createError('CorruptDocument', { stage: 'page-tree' }));
        if (plan.candidates.length === 0) return completed({ pageCount: plan.pageCount, pages: [], undecoded: [], unreadable: 0 });

        // A foreign picture is never extracted: it is drawn by a rasteriser, from the document.
        const wanted = [
          ...new Set(plan.candidates.flatMap((page) => (page.image.encoding.kind === 'foreign' ? page.contents : [...page.contents, page.image.ref]))),
        ];
        const extracted = await this.qpdf(
          directory,
          [
            `--json=${JSON_VERSION}`,
            '--json-key=qpdf',
            ...wanted.map((ref) => `--json-object=${ref}`),
            '--json-stream-data=file',
            `--json-stream-prefix=${STREAM_PREFIX}`,
            '--decode-level=generalized',
            INPUT,
          ],
          call,
        );
        if (extracted.ending !== undefined) return extracted.ending;
        if (extracted.result.exitCode !== EXIT_SUCCESS && extracted.result.exitCode !== EXIT_WARNINGS) return this.failure(extracted.result);
        const streamOf = async (ref: string): Promise<Uint8Array | undefined> => {
          try {
            return new Uint8Array(await readFile(path.join(directory, `${STREAM_PREFIX}-${objectNumber(ref)}`)));
          } catch {
            return undefined;
          }
        };

        const pages: ScannedPage[] = [];
        const undecoded: ScanPlacement[] = [];
        let unreadable = 0;
        for (const candidate of plan.candidates) {
          const parts = await Promise.all(candidate.contents.map(streamOf));
          if (parts.some((part) => part === undefined)) continue;
          // Content streams are concatenated with a separator, as a reader does (ISO 32000-1 7.8.2).
          const content = new Uint8Array(parts.reduce((total, part) => total + (part?.length ?? 0) + 1, 0));
          let offset = 0;
          for (const part of parts) {
            content.set(part ?? new Uint8Array(), offset);
            offset += (part?.length ?? 0) + 1;
            content[offset - 1] = 0x0a;
          }
          const placement = placementOf(content, candidate.image.name);
          if (placement === undefined || !fillsBox(placement, candidate.box)) continue;

          const dotsPerInch = dotsPerInchOf(candidate.image.width, candidate.box);
          const { encoding, width, height } = candidate.image;
          if (encoding.kind === 'foreign') {
            undecoded.push({ pageNumber: candidate.pageNumber, rotate: candidate.rotate, dotsPerInch });
            continue;
          }
          const data = await streamOf(candidate.image.ref);
          const image =
            data === undefined
              ? undefined
              : encoding.kind === 'jpeg'
                ? data[0] === 0xff && data[1] === 0xd8
                  ? data
                  : undefined
                : pngOf(data, width, height, encoding, dotsPerInch);
          if (image === undefined) {
            unreadable += 1;
            continue;
          }
          pages.push({
            pageNumber: candidate.pageNumber,
            rotate: candidate.rotate,
            image,
            format: encoding.kind === 'jpeg' ? 'jpg' : 'png',
            dotsPerInch,
          });
        }
        return completed({ pageCount: plan.pageCount, pages, undecoded, unreadable });
      }),
    );
  }

  /**
   * qpdf's `--overlay`, with rotation set aside around it.
   *
   * qpdf fits an overlay to the page's box, and on a rotated page it also turns the overlay to
   * match how the page is shown. A text layer belongs with the picture, which is drawn in the
   * page's own unrotated space, so the pages being covered are set upright first, overlaid,
   * and given their rotation back — the same value, now on the page itself rather than perhaps
   * inherited, which a reader shows identically.
   */
  overlayTextLayer(request: OverlayRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    if (request.pages.length === 0) return Promise.resolve(failed(createError('InvalidInput', { expectation: 'page-selection' })));
    return guarded('pdf-structure', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), request.document);
        await writeFile(path.join(directory, LAYER), request.layer);
        const step = async (args: readonly string[]): Promise<EngineOutcome<never> | undefined> => {
          const run = await this.qpdf(directory, args, call);
          if (run.ending !== undefined) return run.ending;
          if (run.result.exitCode !== EXIT_SUCCESS && run.result.exitCode !== EXIT_WARNINGS) return this.failure(run.result);
          return undefined;
        };

        const rotated = request.pages.filter((page) => page.rotate !== 0);
        let source = INPUT;
        if (rotated.length > 0) {
          const upright = await step([INPUT, `--rotate=0:${rotated.map((page) => page.pageNumber).join(',')}`, UPRIGHT]);
          if (upright !== undefined) return upright;
          source = UPRIGHT;
        }
        const targets = request.pages.map((page) => page.pageNumber).join(',');
        const overlaid = await step([
          source,
          '--overlay',
          LAYER,
          `--to=${targets}`,
          `--from=1-${request.pages.length}`,
          '--',
          rotated.length > 0 ? OVERLAID : OUTPUT,
        ]);
        if (overlaid !== undefined) return overlaid;
        if (rotated.length > 0) {
          const byAngle = new Map<PageRotation, number[]>();
          for (const page of rotated) byAngle.set(page.rotate, [...(byAngle.get(page.rotate) ?? []), page.pageNumber]);
          const restored = await step([OVERLAID, ...[...byAngle].map(([angle, numbers]) => `--rotate=${angle}:${numbers.join(',')}`), OUTPUT]);
          if (restored !== undefined) return restored;
        }
        try {
          return completed(new Uint8Array(await readFile(path.join(directory, OUTPUT))));
        } catch {
          return engineFailure('pdf-structure', null);
        }
      }),
    );
  }

  /** One run of qpdf in a workspace, its arguments read from a file there. */
  private async qpdf(
    directory: string,
    args: readonly string[],
    call: EngineCall,
  ): Promise<{ readonly result: RunResult; readonly ending: EngineOutcome<never> | undefined }> {
    await writeFile(path.join(directory, ARGUMENTS), `${args.join('\n')}\n`, { mode: 0o600 });
    const result = await launch(this.settings.launcher, {
      executable: this.settings.executable,
      args: [`@${ARGUMENTS}`],
      cwd: directory,
      timeoutMs: this.settings.timeoutMs,
      signal: call.signal,
    });
    return { result, ending: processEnding(result, 'pdf-structure', this.settings.timeoutMs) };
  }

  /** A run that did not succeed, as the taxonomy names it. */
  private failure(result: RunResult): EngineOutcome<never> {
    const known = classifyQpdfFailure(result.stderr, false);
    return known === undefined ? engineFailure('pdf-structure', result.exitCode) : failed(known);
  }

  /** Write the document, run qpdf over it with these arguments, read the result back. */
  private transform(
    document: Uint8Array,
    args: readonly string[],
    passwordSupplied: boolean,
    call: EngineCall,
  ): Promise<EngineOutcome<Uint8Array>> {
    return guarded('pdf-structure', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), document);
        // One argument per line, read by qpdf itself. Keeps passwords off the command line.
        await writeFile(path.join(directory, ARGUMENTS), `${args.join('\n')}\n`, { mode: 0o600 });

        const result = await launch(this.settings.launcher, {
          executable: this.settings.executable,
          args: [`@${ARGUMENTS}`],
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
          signal: call.signal,
        });

        const ending = processEnding(result, 'pdf-structure', this.settings.timeoutMs);
        if (ending !== undefined) return ending;
        if (result.exitCode !== EXIT_SUCCESS && result.exitCode !== EXIT_WARNINGS) {
          const known = classifyQpdfFailure(result.stderr, passwordSupplied);
          return known === undefined ? engineFailure('pdf-structure', result.exitCode) : failed(known);
        }
        try {
          return completed(new Uint8Array(await readFile(path.join(directory, OUTPUT))));
        } catch {
          return engineFailure('pdf-structure', result.exitCode);
        }
      }),
    );
  }
}
