/**
 * `LayoutReader` over Docling: tables for PDF to Excel (FR-203), reflowed HTML for PDF to Word (FR-201).
 *
 * ## The binary
 *
 * `misterpdf-layout`, the program in `docker/layout/layout.py`: Docling (MIT), which reads a
 * page's layout with machine-learning models — the Heron layout model (Apache-2.0) and
 * TableFormer (CDLA-Permissive-2.0) for table structure. It is installed into the layout
 * image, a second image beside the engines image because it is four times the size and only
 * these jobs need it, and it is not expected on a developer's machine. Written against
 * **Docling 2.x**, whose Python interface is what the program calls, and whose version it
 * reports first. OI-04 evaluated it (docs/OI-04-findings.md, "Docling").
 *
 * The launcher it is given starts it with the layout image and that image's CPU allowance,
 * and `threads` says how many cores the allowance is, because PyTorch sizes its thread pool
 * from the host's cores and not from the container's quota.
 *
 * ## Known failure modes, and what each becomes
 *
 *   - **More pages than the limit** (exit 6) is `UnsupportedFormat` (`too-many-pages`),
 *     decided from the page count before any model loads.
 *   - **A document the program cannot open** (exit 2) is `CorruptDocument` (`header`); one
 *     that needs a password (exit 3) is `PasswordRequired`.
 *   - **Memory.** Docling holds page images and model activations; past the container's
 *     limit the kernel kills it, and the outcome is `OutOfMemory`.
 *   - **Deadline.** The process is killed and the outcome is `Timeout`.
 *   - **Anything else**, including Docling reporting the conversion failed, or a result that
 *     does not describe tables, is `EngineFailure`.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createError } from '@misterpdf/core';

import type { EngineAvailability, EngineCall, EngineDescription, EngineOutcome } from '../capabilities/engine.js';
import type { LayoutReader, LayoutRequest, RecognisedCell, RecognisedTable } from '../capabilities/layout-reader.js';
import { completed, engineFailure, failed, guarded, probeVersion, processEnding } from '../process/outcome.js';
import { launch, type Launcher } from '../process/launcher.js';
import { withWorkspace } from '../process/workspace.js';

export const DOCLING_ENGINE: EngineDescription = Object.freeze({
  capability: 'layout-analysis',
  binary: 'misterpdf-layout',
  versions: { minimum: [2, 150], belowMajor: 3 },
  licence: 'MIT',
  failureModes: [
    { symptom: 'pages-beyond-limit', becomes: 'UnsupportedFormat' },
    { symptom: 'document-not-openable', becomes: 'CorruptDocument' },
    { symptom: 'password-needed', becomes: 'PasswordRequired' },
    { symptom: 'memory-exhausted', becomes: 'OutOfMemory' },
    { symptom: 'deadline-passed', becomes: 'Timeout' },
    { symptom: 'result-unreadable', becomes: 'EngineFailure' },
    { symptom: 'unexplained-exit', becomes: 'EngineFailure' },
  ],
} satisfies EngineDescription);

export interface DoclingSettings {
  /** Where the program runs (FR-227): a `ContainerLauncher` on the layout image. */
  readonly launcher: Launcher;
  /** Absolute path to the program (`ENGINE_LAYOUT_BINARY`). */
  readonly executable: string;
  /** Ephemeral directory job workspaces are created under (`API_WORK_DIR`). */
  readonly workRoot: string;
  /** How long one request may run before it is killed (FR-223). */
  readonly timeoutMs: number;
  /**
   * The most pages one document may have, per operation: `ENGINE_LAYOUT_MAX_PAGES` for
   * tables, `ENGINE_LAYOUT_REFLOW_MAX_PAGES` for a reflow. A page of tables costs several
   * times a page of text, and both have the one job deadline.
   */
  readonly maxPages: { readonly tables: number; readonly reflow: number };
  /** How many cores the launcher's CPU allowance is (`ENGINE_LAYOUT_CPU_MILLIS`, rounded up). */
  readonly threads: number;
}

const INPUT = 'document.pdf'; // config-exempt: file name inside the private workspace
const REQUEST = 'request.json'; // config-exempt: file name inside the private workspace
const TABLES_RESULT = 'result.json'; // config-exempt: file name inside the private workspace
const REFLOW_RESULT = 'result.html'; // config-exempt: file name inside the private workspace

/** What the program's exit statuses mean; see `docker/layout/layout.py`. */
const EXIT = { read: 0, unopenable: 2, password: 3, tooManyPages: 6 } as const; // config-exempt: the program's own protocol

type Dictionary = Readonly<Record<string, unknown>>;
const isDictionary = (value: unknown): value is Dictionary => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: unknown, least: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= least;

/** One cell as the program described it, if it describes one that fits its table. */
function cellOf(entry: unknown, rows: number, columns: number): RecognisedCell | undefined {
  if (!isDictionary(entry)) return undefined;
  const { row, column, rowSpan, columnSpan, text, header } = entry;
  if (!whole(row, 0) || !whole(column, 0) || !whole(rowSpan, 1) || !whole(columnSpan, 1)) return undefined;
  if (typeof text !== 'string' || typeof header !== 'boolean') return undefined;
  if (row + rowSpan > rows || column + columnSpan > columns) return undefined;
  return { row, column, rowSpan, columnSpan, text, header };
}

/** One table as the program described it, if every part of it checks out. */
function tableOf(entry: unknown): RecognisedTable | undefined {
  if (!isDictionary(entry)) return undefined;
  const { page, rows, columns, cells } = entry;
  if (!whole(page, 1) || !whole(rows, 0) || !whole(columns, 0) || !Array.isArray(cells)) return undefined;
  const read = (cells as readonly unknown[]).map((cell) => cellOf(cell, rows, columns));
  if (read.some((cell) => cell === undefined)) return undefined;
  return { pageNumber: page, rows, columns, cells: read.filter((cell): cell is RecognisedCell => cell !== undefined) };
}

/** Every table in the program's result, or `undefined` if any part of it does not check out. */
export function tablesIn(described: unknown): readonly RecognisedTable[] | undefined {
  if (!isDictionary(described) || !Array.isArray(described['tables'])) return undefined;
  const tables = (described['tables'] as readonly unknown[]).map(tableOf);
  return tables.some((table) => table === undefined) ? undefined : tables.filter((table): table is RecognisedTable => table !== undefined);
}

export class DoclingLayoutEngine implements LayoutReader {
  readonly capability = 'layout-analysis' as const;

  constructor(private readonly settings: DoclingSettings) {}

  availability(call: EngineCall): Promise<EngineAvailability> {
    return withWorkspace(this.settings.workRoot, (directory) =>
      probeVersion(
        {
          launcher: this.settings.launcher,
          executable: this.settings.executable,
          args: ['--version'],
          versions: DOCLING_ENGINE.versions,
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
        },
        call,
      ),
    ).catch((): EngineAvailability => ({ available: false, reason: 'missing' }));
  }

  tables(request: LayoutRequest, call: EngineCall): Promise<EngineOutcome<readonly RecognisedTable[]>> {
    return this.read(request, 'tables', call, async (directory, exitCode) => {
      let described: unknown;
      try {
        described = JSON.parse(await readFile(path.join(directory, TABLES_RESULT), 'utf8'));
      } catch {
        return engineFailure('layout-analysis', exitCode);
      }
      const tables = tablesIn(described);
      return tables === undefined ? engineFailure('layout-analysis', exitCode) : completed(tables);
    });
  }

  reflow(request: LayoutRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return this.read(request, 'reflow', call, async (directory, exitCode) => {
      let html: Buffer;
      try {
        html = await readFile(path.join(directory, REFLOW_RESULT));
      } catch {
        return engineFailure('layout-analysis', exitCode);
      }
      return html.length === 0 ? engineFailure('layout-analysis', exitCode) : completed(new Uint8Array(html));
    });
  }

  /** Run one operation over the document, and hand its workspace to `collect` if it read it. */
  private read<T>(
    request: LayoutRequest,
    operation: 'tables' | 'reflow',
    call: EngineCall,
    collect: (directory: string, exitCode: number) => Promise<EngineOutcome<T>>,
  ): Promise<EngineOutcome<T>> {
    return guarded('layout-analysis', call, () =>
      withWorkspace(this.settings.workRoot, async (directory) => {
        await writeFile(path.join(directory, INPUT), request.document);
        const order = { operation, maxPages: this.settings.maxPages[operation], threads: this.settings.threads };
        await writeFile(path.join(directory, REQUEST), JSON.stringify(order));

        const result = await launch(this.settings.launcher, {
          executable: this.settings.executable,
          args: [INPUT, REQUEST],
          cwd: directory,
          timeoutMs: this.settings.timeoutMs,
          signal: call.signal,
        });
        const ending = processEnding(result, 'layout-analysis', this.settings.timeoutMs);
        if (ending !== undefined) return ending;
        switch (result.exitCode) {
          case EXIT.read:
            break;
          case EXIT.unopenable:
            return failed(createError('CorruptDocument', { stage: 'header' }));
          case EXIT.password:
            return failed(createError('PasswordRequired', {}));
          case EXIT.tooManyPages:
            return failed(createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' }));
          default:
            return engineFailure('layout-analysis', result.exitCode);
        }
        return collect(directory, EXIT.read);
      }),
    );
  }
}
