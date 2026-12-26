/**
 * Merge PDF — FR-101.
 *
 * The success path is the easy half. What these cover is the other one: every way a
 * document can be unmergeable, cancellation part-way through, and the two invariants a
 * client tool has to prove rather than assert — that it imports nothing it should not
 * (INV-1) and that nothing about the user's file leaves the device (INV-6).
 *
 * They run the real library over real documents. That is deliberate and it is what makes
 * the error classifier trustworthy: it discriminates pdf-lib's failures by message text,
 * because pdf-lib's exported error classes do not survive `instanceof` in its published
 * build, and message text is exactly the kind of thing a version bump reworks. A mock would
 * agree with the classifier forever and prove nothing.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  asFileName,
  isToolError,
  serveToolModule,
  ToolErrorException,
  type FormatId,
  type InputDocument,
  type ToolContext,
  type ToolError,
  type ToolInput,
  type ToolProgress,
  type WorkerMessage,
  type WorkerMessageEvent,
  type WorkerSelfPort,
} from '@misterpdf/core';

import { mergePdf } from './merge-pdf.js';
import {
  emptyBytes,
  encryptedPdf,
  headerOnly,
  notAPdf,
  onePagePdf,
  pageWidthsOf,
  pdfWithPageWidths,
  truncatedPdf,
} from './fixtures.js';

// --- Harness -------------------------------------------------------------------------

const document_ = (bytes: Uint8Array, name = 'input.pdf', format: FormatId = 'pdf'): InputDocument => ({
  name: asFileName(name),
  bytes: asFileContent(bytes),
  format,
});

const inputOf = (documents: readonly InputDocument[]): ToolInput => ({ documents });

/** A context that records what the tool reported, which is half of what UI-04 asks for. */
function recordingContext(signal?: AbortSignal): {
  readonly ctx: ToolContext;
  readonly progress: ToolProgress[];
} {
  const progress: ToolProgress[] = [];
  return {
    progress,
    ctx: {
      onProgress: (report) => progress.push(report),
      signal: signal ?? new AbortController().signal,
    },
  };
}

/**
 * Run the tool and return the `ToolError` it refused with, or fail the test.
 *
 * Nothing is rethrown. A bare `throw` inside `packages/tools-client` is a lint error —
 * every failure resolves to a kind from the taxonomy — and the rule covers this file too,
 * which is right: a test that rethrows an unclassified error reports it as a crash rather
 * than as the finding it is.
 */
async function refusalOf(input: ToolInput, signal?: AbortSignal): Promise<ToolError> {
  const { ctx } = recordingContext(signal);
  const thrown: unknown = await mergePdf.run(input, {}, ctx).then(
    () => undefined,
    (error: unknown) => error,
  );
  if (thrown instanceof ToolErrorException) return thrown.error;
  return expect.unreachable(`expected a refusal from the taxonomy, got: ${String(thrown)}`);
}

// --- Merging -------------------------------------------------------------------------

describe('merging', () => {
  it('combines two documents into one', async () => {
    const first = await pdfWithPageWidths([210, 211]);
    const second = await pdfWithPageWidths([310, 311, 312]);

    const output = await mergePdf.run(
      inputOf([document_(first, 'first.pdf'), document_(second, 'second.pdf')]),
      {},
      recordingContext().ctx,
    );

    expect(output.documents).toHaveLength(1);
    const merged = output.documents[0];
    expect(merged?.format).toBe('pdf');
    expect(await pageWidthsOf(merged?.bytes ?? new Uint8Array())).toEqual([210, 211, 310, 311, 312]);
  });

  // FR-101: user-defined ordering. The order is the order of the input, so this is the
  // assertion that the tool honours the one choice the interface makes on the user's
  // behalf. Page widths are the marker; see the fixtures for why.
  it('keeps the documents in the order they were given', async () => {
    const widths = [140, 160, 120, 180];
    const documents = await Promise.all(widths.map((width) => onePagePdf(width)));

    const output = await mergePdf.run(
      inputOf(documents.map((bytes, index) => document_(bytes, `f${index}.pdf`))),
      {},
      recordingContext().ctx,
    );

    expect(await pageWidthsOf(output.documents[0]?.bytes ?? new Uint8Array())).toEqual(widths);
  });

  it('reversing the input reverses the output', async () => {
    // The same four files the other way round. Without this, a tool that happened to sort
    // its inputs would pass the test above on an already-sorted list.
    const widths = [140, 160, 120, 180];
    const documents = await Promise.all(widths.map((width) => onePagePdf(width)));
    const reversed = [...documents].reverse();

    const output = await mergePdf.run(
      inputOf(reversed.map((bytes, index) => document_(bytes, `f${index}.pdf`))),
      {},
      recordingContext().ctx,
    );

    expect(await pageWidthsOf(output.documents[0]?.bytes ?? new Uint8Array())).toEqual(
      [...widths].reverse(),
    );
  });

  // PR-06 budgets exactly this shape of work: ten files, client-side. The budget itself is
  // measured on a device, not here; what this asserts is that ten documents produce ten
  // documents' worth of pages, in order, with nothing dropped.
  it('combines ten documents', async () => {
    const widths = Array.from({ length: 10 }, (_, index) => 100 + index * 10);
    const documents = await Promise.all(widths.map((width) => onePagePdf(width)));

    const output = await mergePdf.run(
      inputOf(documents.map((bytes, index) => document_(bytes, `f${index}.pdf`))),
      {},
      recordingContext().ctx,
    );

    expect(await pageWidthsOf(output.documents[0]?.bytes ?? new Uint8Array())).toEqual(widths);
  });

  it('merges a single document into a copy of itself', async () => {
    // Not an error. "Two or more" is FR-101's description of the interface, where the
    // registry's `minimumDocuments` states it as an affordance; a tool given one document
    // has an unambiguous answer and gives it (UI-10).
    const only = await pdfWithPageWidths([210, 220]);

    const output = await mergePdf.run(inputOf([document_(only, 'only.pdf')]), {}, recordingContext().ctx);

    expect(await pageWidthsOf(output.documents[0]?.bytes ?? new Uint8Array())).toEqual([210, 220]);
  });

  it('suggests a name derived from the first document', async () => {
    const first = await onePagePdf();
    const second = await onePagePdf();

    const output = await mergePdf.run(
      inputOf([document_(first, 'invoice-january.pdf'), document_(second, 'receipt.pdf')]),
      {},
      recordingContext().ctx,
    );

    expect(output.documents[0]?.suggestedName).toBe('invoice-january-merged.pdf');
  });

  it.each([
    // The extension is matched case-insensitively; the stem keeps the capitals the user
    // gave it, because renaming someone's file is not this tool's business.
    ['REPORT.PDF', 'REPORT-merged.pdf'],
    ['Report.Pdf', 'Report-merged.pdf'],
    ['notes', 'notes-merged.pdf'],
    ['  spaced  ', 'spaced-merged.pdf'],
    ['', 'document-merged.pdf'],
    ['.pdf', 'document-merged.pdf'],
  ])('derives a usable name from %j', async (name, expected) => {
    const bytes = await onePagePdf();
    const output = await mergePdf.run(inputOf([document_(bytes, name)]), {}, recordingContext().ctx);
    expect(output.documents[0]?.suggestedName).toBe(expected);
  });

  it('produces a document a reader can open', async () => {
    const documents = await Promise.all([onePagePdf(150), onePagePdf(250)]);
    const output = await mergePdf.run(
      inputOf(documents.map((bytes) => document_(bytes))),
      {},
      recordingContext().ctx,
    );

    const bytes = output.documents[0]?.bytes ?? new Uint8Array();
    // The header, and a PDF that round-trips through a fresh parse. A merged file that
    // only this tool can read is not a merged file.
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    await expect(PDFDocument.load(bytes, { throwOnInvalidObject: true })).resolves.toBeDefined();
  });
});

// --- Progress (UI-04) ------------------------------------------------------------------

describe('progress', () => {
  it('reports determinately while copying and indeterminately while writing', async () => {
    const documents = await Promise.all([onePagePdf(), onePagePdf(), onePagePdf()]);
    const { ctx, progress } = recordingContext();

    await mergePdf.run(inputOf(documents.map((bytes) => document_(bytes))), {}, ctx);

    const determinate = progress.filter((report) => report.determinacy === 'determinate');
    expect(determinate.map((report) => report.determinacy === 'determinate' && report.completed)).toEqual([
      0, 1, 2, 3,
    ]);
    for (const report of determinate) {
      // A determinate report of nothing is indeterminate; the contract says total is never
      // zero, and a progress bar divides by it.
      expect(report.determinacy === 'determinate' && report.total).toBe(3);
    }

    // Writing the output is one opaque call, so the last word on the run is honest about
    // not knowing how far along it is.
    expect(progress.at(-1)).toEqual({ determinacy: 'indeterminate', stage: 'assemble' });
  });

  it('never reports more completed than total', async () => {
    const documents = await Promise.all([onePagePdf(), onePagePdf()]);
    const { ctx, progress } = recordingContext();

    await mergePdf.run(inputOf(documents.map((bytes) => document_(bytes))), {}, ctx);

    for (const report of progress) {
      if (report.determinacy !== 'determinate') continue;
      expect(report.completed).toBeLessThanOrEqual(report.total);
      expect(report.completed).toBeGreaterThanOrEqual(0);
    }
  });

  it('names a stage the user can be told about', async () => {
    // REL-03: when a run fails for want of memory the user is told which part of the
    // operation ran out, and the stage comes from the last progress report. A report naming
    // a stage nothing recognises would render as a blank.
    const documents = await Promise.all([onePagePdf()]);
    const { ctx, progress } = recordingContext();

    await mergePdf.run(inputOf(documents.map((bytes) => document_(bytes))), {}, ctx);

    for (const report of progress) {
      expect(['load', 'process', 'assemble']).toContain(report.stage);
    }
  });
});

// --- Refusals ----------------------------------------------------------------------

describe('refusals', () => {
  it('refuses a document that is not a PDF', async () => {
    const good = await onePagePdf();
    const error = await refusalOf(
      inputOf([document_(good), document_(notAPdf(), 'letter.docx', 'docx')]),
    );

    expect(error.kind).toBe('UnsupportedFormat');
    expect(error.detail).toEqual({ detected: 'docx', accepted: ['pdf'] });
  });

  it('refuses before doing any work, so a bad file costs nothing', async () => {
    // The format check runs over the whole selection before the first document is parsed.
    // The alternative — refusing on reaching the bad file — spends a minute merging nine
    // documents and then throws the result away.
    const good = await onePagePdf();
    const { ctx, progress } = recordingContext();
    await expect(
      mergePdf.run(inputOf([document_(good), document_(notAPdf(), 'x.png', 'png')]), {}, ctx),
    ).rejects.toThrow();
    expect(progress).toHaveLength(0);
  });

  // FR-117, LEG-04: the document is protected and we do not get in. The kind carries no
  // attempt count because the system must not look as though trying again might work.
  it('refuses an encrypted document, asking for the password', async () => {
    const good = await onePagePdf();
    const error = await refusalOf(inputOf([document_(good), document_(await encryptedPdf())]));

    expect(error.kind).toBe('PasswordRequired');
    expect(error.detail).toEqual({});
  });

  it('refuses an encrypted document even when it is the first one', async () => {
    const error = await refusalOf(inputOf([document_(await encryptedPdf())]));
    expect(error.kind).toBe('PasswordRequired');
  });

  it('refuses an empty selection', async () => {
    const error = await refusalOf(inputOf([]));
    expect(error.kind).toBe('InvalidInput');
    expect(error.detail).toEqual({ expectation: 'file-selection' });
  });

  /**
   * Damaged documents, and where the damage is.
   *
   * Each stage is reachable, and each is reached by a different kind of real damage. The
   * stage is what FR-703 counts: a thousand failures at `cross-reference-table` and none at
   * `header` says something about the files people bring, and a stage that was guessed says
   * nothing at all.
   */
  it.each([
    ['bytes that are not a PDF', () => Promise.resolve(notAPdf()), 'header'],
    ['an empty file', () => Promise.resolve(emptyBytes()), 'header'],
    ['a header with nothing behind it', () => Promise.resolve(headerOnly()), 'page-tree'],
    ['a truncated document', () => truncatedPdf(0.6), 'cross-reference-table'],
    ['a document cut just short', () => truncatedPdf(0.9), 'cross-reference-table'],
  ])('refuses %s as damaged', async (_label, makeBytes, stage) => {
    const good = await onePagePdf();
    const error = await refusalOf(inputOf([document_(good), document_(await makeBytes())]));

    expect(error.kind).toBe('CorruptDocument');
    expect(error.detail).toEqual({ stage });
  });

  it('refuses a damaged document rather than silently merging what it could read', async () => {
    // The reason `throwOnInvalidObject` is set. pdf-lib's default is to warn, guess at the
    // broken object's extent and carry on, which turns a truncated input into a finished
    // document with damage in the middle and nothing said about it.
    const good = await pdfWithPageWidths([210, 220]);
    const broken = await truncatedPdf(0.6);

    await expect(
      mergePdf.run(inputOf([document_(good), document_(broken)]), {}, recordingContext().ctx),
    ).rejects.toThrow();
  });

  it('refuses with a kind from the taxonomy and nothing else', async () => {
    const error = await refusalOf(inputOf([document_(notAPdf())]));
    expect(isToolError(error)).toBe(true);
  });
});

// --- Cancellation --------------------------------------------------------------------

describe('cancellation', () => {
  it('stops part-way through, and does not report a failure', async () => {
    const documents = await Promise.all(Array.from({ length: 8 }, () => onePagePdf()));
    const controller = new AbortController();
    const { ctx, progress } = recordingContext(controller.signal);

    // Cancel once the third document has been copied: part-way through, with work done and
    // work left, which is the only interesting moment to cancel at.
    const original = ctx.onProgress;
    const cancellingCtx: ToolContext = {
      signal: controller.signal,
      onProgress: (report) => {
        original(report);
        if (report.determinacy === 'determinate' && report.completed === 3) controller.abort();
      },
    };

    await expect(mergePdf.run(inputOf(documents.map((b) => document_(b))), {}, cancellingCtx)).rejects.toThrow();

    // Not a ToolError: cancellation is not a failure, and the taxonomy has no kind for it.
    // The worker side turns a throw on an aborted signal into `aborted`, which is asserted
    // end to end below.
    const thrown = await mergePdf
      .run(inputOf(documents.map((b) => document_(b))), {}, { signal: AbortSignal.abort(), onProgress: () => {} })
      .catch((error: unknown) => error);
    expect(thrown).not.toBeInstanceOf(ToolErrorException);

    // It stopped where it was asked to, rather than finishing the remaining five.
    const copied = progress.filter((r) => r.determinacy === 'determinate').at(-1);
    expect(copied?.determinacy === 'determinate' && copied.completed).toBe(3);
  });

  it('stops before doing anything when the signal is already set', async () => {
    const documents = await Promise.all([onePagePdf(), onePagePdf()]);
    const { progress } = recordingContext();

    await expect(
      mergePdf.run(
        inputOf(documents.map((b) => document_(b))),
        {},
        { signal: AbortSignal.abort(), onProgress: (r) => progress.push(r) },
      ),
    ).rejects.toThrow();

    // The initial `load` report is allowed; nothing was copied.
    expect(progress.filter((r) => r.determinacy === 'determinate' && r.completed > 0)).toHaveLength(0);
  });

  /**
   * End to end, through the worker side of the bridge.
   *
   * The unit assertions above say the tool throws. What a user experiences is what
   * `serveToolModule` reports, and the contract is that a cancelled run settles as
   * `aborted` — not as a failure with a borrowed kind. That is the assertion worth having,
   * and it needs the real server rather than a stub.
   */
  it('settles as aborted, not as a failure, through the worker server', async () => {
    const documents = await Promise.all(Array.from({ length: 6 }, () => onePagePdf()));
    const sent: WorkerMessage[] = [];
    let listener: ((event: WorkerMessageEvent) => void) | undefined;

    const port: WorkerSelfPort = {
      postMessage: (message: unknown) => {
        const sentMessage = message as WorkerMessage;
        sent.push(sentMessage);
        // Cancel the instant the first document has been copied. Delivered from inside the
        // progress message rather than after an await, because six small documents merge
        // faster than a queued abort can reach them — and this is the moment a user
        // actually presses cancel: part-way, with work done and work left.
        if (
          sentMessage.type === 'progress' &&
          sentMessage.progress.determinacy === 'determinate' &&
          sentMessage.progress.completed === 1
        ) {
          listener?.({ data: { type: 'abort', runId: 'r1' } });
        }
      },
      addEventListener: (_type, candidate) => {
        listener = candidate;
      },
      removeEventListener: () => {
        listener = undefined;
      },
    };

    const stop = serveToolModule(mergePdf, port);
    expect(sent).toEqual([{ type: 'ready' }]);

    listener?.({
      data: { type: 'run', runId: 'r1', input: inputOf(documents.map((b) => document_(b))), options: {} },
    });

    await vi.waitFor(() => {
      expect(sent.some((m) => m.type === 'aborted' || m.type === 'completed' || m.type === 'failed')).toBe(true);
    });

    const settlement = sent.find((m) => m.type === 'aborted' || m.type === 'completed' || m.type === 'failed');
    expect(settlement?.type).toBe('aborted');
    stop();
  });
});

// --- INV-1: a tool is (buffers, options) => buffers -------------------------------------

describe('INV-1', () => {
  const here = join(process.cwd(), 'packages/tools-client/src');

  /**
   * The source with its comments removed.
   *
   * Necessary rather than fastidious: this file's own documentation explains that a pdf-lib
   * message can contain "the document", and a scan that reads prose would call that a DOM
   * access. Approximate by design — it is a regex, not a parser — because the real boundary
   * is the `no-restricted-globals` rule in `eslint.config.mjs`. This scan exists to state
   * the invariant where someone reading the tests will see it.
   */
  const codeOf = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

  const sources = readdirSync(join(here, 'merge-pdf'))
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => ({ name, text: readFileSync(join(here, 'merge-pdf', name), 'utf8') }))
    .concat({ name: 'index.ts', text: readFileSync(join(here, 'index.ts'), 'utf8') })
    .map(({ name, text }) => ({ name, text, code: codeOf(text) }));

  it('reads its own sources, so an empty scan cannot pass', () => {
    expect(sources.length).toBeGreaterThanOrEqual(3);
    expect(sources.map((s) => s.name)).toContain('merge-pdf.ts');
  });

  it.each([['@misterpdf/ui'], ['@misterpdf/config'], ['@misterpdf/engines'], ['@misterpdf/web'], ['@misterpdf/api']])(
    'imports nothing from %s',
    (specifier) => {
      for (const source of sources) {
        expect(source.text, source.name).not.toContain(`from '${specifier}`);
      }
    },
  );

  it('imports no internal package but core', () => {
    for (const source of sources) {
      for (const match of source.text.matchAll(/from '(@misterpdf\/[^']+)'/g)) {
        expect(match[1], source.name).toBe('@misterpdf/core');
      }
    }
  });

  it('climbs out of no package with a relative path', () => {
    for (const source of sources) {
      expect(source.text, source.name).not.toMatch(/from '\.\.\/\.\.\//);
    }
  });

  /**
   * FR-100 and the product's privacy claim, proved rather than asserted.
   *
   * Two halves, because each misses what the other catches. The scan finds a network call
   * written into the tool; the stubs find one made by anything the tool reaches, pdf-lib
   * included. Neither alone is evidence.
   */
  it('names no way of reaching the network', () => {
    for (const source of sources) {
      expect(source.code, source.name).not.toMatch(/\bfetch\s*\(/);
      expect(source.code, source.name).not.toMatch(/XMLHttpRequest|sendBeacon|WebSocket|EventSource/);
    }
  });

  it('names no way of reaching storage or the DOM', () => {
    for (const source of sources) {
      expect(source.code, source.name).not.toMatch(/localStorage|sessionStorage|indexedDB|\bcaches\b/);
      expect(source.code, source.name).not.toMatch(/\bwindow\.|\bnavigator\.|\bglobalThis\b/);
    }
  });

  it('strips comments before scanning, and still sees the code', () => {
    // Without this the scan above could pass by stripping everything.
    const merge = sources.find((source) => source.name === 'merge-pdf.ts');
    expect(merge?.code).toContain('PDFDocument.load');
    expect(merge?.code).not.toContain('load-bearing');
  });
});

// --- INV-6: nothing about the file leaves the device -------------------------------------

describe('INV-6', () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    // `vi.stubGlobal` rather than assignment: Node defines `navigator` as a getter-only
    // global, and assigning to it throws.
    // Records and returns. An earlier version threw, which reads as a stronger block and is
    // a lint error here for good reason: a literal throw in this package is how an
    // unclassified failure gets invented. Recording is all the assertion needs.
    const record = (name: string) => () => {
      calls.push(name);
    };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) {
      vi.stubGlobal(name, vi.fn(record(name)));
    }
    vi.stubGlobal('navigator', { sendBeacon: vi.fn(record('sendBeacon')) });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is watching something, so an empty call list means something', () => {
    // A stub nothing can reach would make every assertion below vacuous.
    // The point of this line is that the request never leaves the stub, so the address is
    // not something that could be configurable.
    void globalThis.fetch('https://example.invalid'); // config-exempt: RFC 2606 reserved TLD, never resolves
    expect(calls).toEqual(['fetch']);
  });

  it('makes no network request while merging', async () => {
    const documents = await Promise.all([onePagePdf(), onePagePdf(), onePagePdf()]);
    await mergePdf.run(inputOf(documents.map((b) => document_(b, 'confidential-contract.pdf'))), {}, recordingContext().ctx);
    expect(calls).toEqual([]);
  });

  it('makes no network request while refusing a damaged document', async () => {
    // The failure path is the one that tends to acquire a reporting call.
    await mergePdf
      .run(inputOf([document_(await truncatedPdf(0.6), 'confidential-contract.pdf')]), {}, recordingContext().ctx)
      .catch(() => undefined);
    expect(calls).toEqual([]);
  });

  /**
   * SEC-11 and FR-720: no file name, file content or document metadata in an error.
   *
   * `Safe<D>` already makes a free-form string in a detail a compile error, so this cannot
   * fail while the types hold. It is here because the guarantee is the product's, not
   * TypeScript's: a future kind carrying a `string` would compile and this would fail.
   */
  it('carries no file name or content in what it refuses with', async () => {
    const name = 'patient-record-2026.pdf';
    const marker = 'MISTERPDF-CONTENT-MARKER';
    const bytes = new TextEncoder().encode(`%PDF-1.7\n${marker}`);

    const error = await refusalOf(inputOf([document_(bytes, name)]));
    const serialised = JSON.stringify(error);

    expect(serialised).not.toContain(name);
    expect(serialised).not.toContain('patient-record');
    expect(serialised).not.toContain(marker);
    expect(serialised).not.toContain('.pdf');
  });

  it('carries no file name in the message of the exception it throws', async () => {
    // `ToolErrorException` sets `message` to the stable API code and nothing else, because a
    // free-form message is where a file name ends up in a stack trace.
    const documents = [document_(notAPdf(), 'board-minutes-confidential.pdf')];
    const thrown = await mergePdf
      .run(inputOf(documents), {}, recordingContext().ctx)
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(ToolErrorException);
    const message = thrown instanceof Error ? thrown.message : '';
    expect(message).not.toContain('board-minutes');
    expect(message).not.toContain('.pdf');
  });
});
