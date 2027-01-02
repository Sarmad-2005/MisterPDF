/**
 * The worker loop — FR-222, FR-223, FR-227, DC-07.
 *
 * Asks the job service for a job, runs its program in the sandbox, and tells the service
 * how it ended. That is all it does, and it remembers nothing between jobs: the job comes
 * from the store, the files are in the job's directory, the outcome goes back to the store.
 * So a worker can be killed at any moment and another started anywhere, and the only
 * consequence is the job it was holding, which the sweep fails when its lease runs out.
 *
 * The deadline is the job's, 120 seconds of wall clock (FR-223). A program job is killed
 * and reaped by the sandbox at it. A conversion is two engine calls — the conversion, then
 * the removal of what the conversion engine wrote about itself — and the deadline covers
 * both: each engine program is killed at the job's limit, and whatever is still running
 * when the job's own clock runs out is cancelled, its container removed, and the job
 * failed as `Timeout`. OCR is three or four engine calls under the same deadline: find the
 * scans, draw those whose pictures the structure engine does not decode, recognise them, lay
 * the text over them. A conversion from PDF is three as well: read the
 * document's properties, check it is not all scans, convert. PDF to Excel is the same three,
 * with the layout engine recognising the tables in place of the converter, and the workbook
 * written here rather than by an engine (FR-203). PDF to Word is four: properties, the scan
 * check, the layout engine's reflow, and the converter's import of it (FR-201). Repair is one:
 * the structure engine's rebuild (FR-210). HTML to PDF is two: the render, whose requests
 * the renderer checks one by one under the same deadline, and the provenance removal (FR-207).
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { createError, en, interpolate, type ToolError } from '@misterpdf/core';
import {
  OFFICE_FORMATS,
  SCRATCH_INPUT,
  SCRATCH_OUTPUT,
  sheetTables,
  workbookOf,
  type DocumentConverter,
  type EngineCall,
  type EngineProgress,
  type HtmlRenderer,
  type RenderSource,
  type OfficeFormat,
  type JobSandbox,
  type LayoutReader,
  type OcrEngine,
  type PageRasterizer,
  type PdfStructureTool,
  type RecognitionLanguage,
  type ScannedDocument,
  type ScannedPage,
} from '@misterpdf/engines';

import { SCRATCH_ADDRESS, type ClaimedJob, type JobService } from './service.js';

/** The engines a worker runs jobs with. On a server, every one starts its programs in containers. */
export interface Engines {
  readonly sandbox: JobSandbox;
  readonly converter: DocumentConverter;
  readonly structure: PdfStructureTool;
  readonly ocr: OcrEngine;
  /** Draws the scanned pages whose pictures the structure engine does not decode (FR-208). */
  readonly rasterizer: PageRasterizer;
  /** Recognises a document's tables and reflows it, for PDF to Excel and PDF to Word (FR-203, FR-201). */
  readonly layout: LayoutReader;
  /** Renders pasted markup or a web page, fetching only what SEC-06 allows (FR-207). */
  readonly renderer: HtmlRenderer;
  /** What every scanned page is recognised in (`ENGINE_OCR_LANGUAGES`, FR-208). */
  readonly ocrLanguages: readonly RecognitionLanguage[];
}

/** How a job ended, as the worker records it. */
type Ending = { readonly status: 'completed' } | { readonly status: 'failed'; readonly error: ToolError } | { readonly status: 'aborted' };

const COMPLETED: Ending = { status: 'completed' };

/** Where a job step reports how far it has got, for the job's status (FR-208). */
type Report = (progress: EngineProgress) => void;

export interface WorkerSettings {
  /** This process's name in the store, so a lease records who holds it. Random per start. */
  readonly workerId: string;
  /** Jobs this worker runs at once (`API_MAX_CONCURRENT_CONVERSIONS`). */
  readonly concurrency: number;
  /** How long an idle worker waits before asking again (`API_WORKER_POLL_MS`). */
  readonly pollMs: number;
  /** A job's wall-clock limit (`API_JOB_TIMEOUT_SECONDS`, FR-223). */
  readonly jobTimeoutMs: number;
}

export interface RunningWorker {
  /** Stop claiming, let running jobs finish, and resolve when they have. */
  stop(): Promise<void>;
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });

/** Convert an office document to PDF, remove the converter's stamp, write the output. */
async function officeToPdf(engines: Engines, job: ClaimedJob, call: EngineCall): Promise<Ending> {
  const from = OFFICE_FORMATS.find((format) => format === job.inputFormat);
  if (from === undefined) {
    return { status: 'failed', error: createError('UnsupportedFormat', { detected: job.inputFormat, accepted: job.operation.accepts }) };
  }
  const document = new Uint8Array(await readFile(path.join(job.scratch, SCRATCH_INPUT)));
  const converted = await engines.converter.convert({ document, conversion: { from, to: 'pdf' } }, call);
  if (converted.status !== 'completed') return converted;
  const clean = await engines.structure.removeProvenance({ document: converted.value }, call);
  if (clean.status !== 'completed') return clean;
  await writeFile(path.join(job.scratch, SCRATCH_OUTPUT), clean.value, { mode: 0o600 });
  return COMPLETED;
}

/**
 * Every scanned page with its picture, in page order: those the structure engine extracted, and
 * those it placed but could not decode, drawn by the rasteriser at the resolution they were
 * scanned at. A fax or JBIG2 scan is read this way, as is any picture whose stored samples are
 * not what the page shows.
 */
async function scanPictures(
  engines: Engines,
  document: Uint8Array,
  scanned: ScannedDocument,
  call: EngineCall,
): Promise<{ readonly status: 'completed'; readonly pages: readonly ScannedPage[] } | Exclude<Ending, { status: 'completed' }>> {
  const { pages, undecoded } = scanned;
  if (undecoded.length === 0) return { status: 'completed', pages };
  const drawn = await engines.rasterizer.renderPages(
    { document, pages: undecoded.map(({ pageNumber, dotsPerInch }) => ({ pageNumber, dotsPerInch })) },
    call,
  );
  if (drawn.status !== 'completed') return drawn;
  const rotations = new Map(undecoded.map(({ pageNumber, rotate }) => [pageNumber, rotate]));
  const pictures: ScannedPage[] = drawn.value.map(({ pageNumber, dotsPerInch, image, format }) => ({
    pageNumber,
    rotate: rotations.get(pageNumber) ?? 0,
    dotsPerInch,
    image,
    format,
  }));
  return { status: 'completed', pages: [...pages, ...pictures].sort((a, b) => a.pageNumber - b.pageNumber) };
}

/**
 * Make a scanned PDF searchable: recognise each scanned page's picture and lay the text over
 * that page, invisibly (FR-208).
 *
 * No provenance removal follows, unlike a conversion: nothing here starts a new document, so
 * the input's own metadata is what the output carries, and removing it would take the user's
 * title away. The text layer is drawn into the pages rather than described in the metadata.
 */
async function ocrPdf(engines: Engines, job: ClaimedJob, call: EngineCall, report: Report): Promise<Ending> {
  const document = new Uint8Array(await readFile(path.join(job.scratch, SCRATCH_INPUT)));
  const scanned = await engines.structure.scannedPages({ document }, call);
  if (scanned.status !== 'completed') return scanned;
  const pictures = await scanPictures(engines, document, scanned.value, call);
  if (pictures.status !== 'completed') return pictures;
  const { pages } = pictures;
  if (pages.length === 0) {
    const feature = scanned.value.unreadable > 0 ? 'unreadable-scan' : 'no-scanned-pages';
    return { status: 'failed', error: createError('UnsupportedFormat', { detected: 'pdf', accepted: job.operation.accepts, feature }) };
  }
  // Recognition is where an OCR job's time goes, a few seconds a page, so it is the step
  // whose progress the user is shown page by page (FR-208).
  const layer = await engines.ocr.textLayer(
    {
      pages: pages.map(({ image, format, dotsPerInch }) => ({ image, format, dotsPerInch })),
      languages: engines.ocrLanguages,
    },
    { ...call, onProgress: report },
  );
  if (layer.status !== 'completed') return layer;
  const searchable = await engines.structure.overlayTextLayer(
    { document, layer: layer.value, pages: pages.map(({ pageNumber, rotate }) => ({ pageNumber, rotate })) },
    call,
  );
  if (searchable.status !== 'completed') return searchable;
  await writeFile(path.join(job.scratch, SCRATCH_OUTPUT), searchable.value, { mode: 0o600 });
  return COMPLETED;
}

/**
 * Rebuild a damaged PDF: its cross-reference table and trailer, and every object that can
 * still be read (FR-210). Like OCR, no provenance step follows: nothing new is made, and the
 * document's own title and dates are what it should keep. A file with nothing left to
 * rebuild fails as corrupt, rather than coming back as an empty document.
 */
async function repairPdf(engines: Engines, job: ClaimedJob, call: EngineCall): Promise<Ending> {
  const document = new Uint8Array(await readFile(path.join(job.scratch, SCRATCH_INPUT)));
  const repaired = await engines.structure.repair({ document }, call);
  if (repaired.status !== 'completed') return repaired;
  await writeFile(path.join(job.scratch, SCRATCH_OUTPUT), repaired.value, { mode: 0o600 });
  return COMPLETED;
}

/**
 * Convert a PDF to an office format, carrying the document's own properties across (FR-205,
 * FR-800).
 *
 * The properties are read first, so a document the structure engine cannot open, because
 * it is encrypted or damaged, fails before anything is converted. The document is then
 * refused if every page is a scan. The output would be slides of pictures with nothing to
 * edit, which looks right and is useless (OI-04). A document with some scanned pages is
 * converted, and those pages become pictures, as they would in any editor.
 *
 * No provenance step follows: the office package the converter returns already names no
 * software and carries exactly these properties (see `DocumentConverter.convert`).
 */
/**
 * Why a PDF cannot be converted to an office format because every page is a scan, or
 * `undefined` if some page has text. A scan converted as it is gives pictures of the pages,
 * which looks right and is useless (FR-205, OI-04).
 */
async function allScanned(engines: Engines, job: ClaimedJob, document: Uint8Array, call: EngineCall): Promise<Ending | undefined> {
  const scanned = await engines.structure.scannedPages({ document }, call);
  if (scanned.status !== 'completed') return scanned;
  const { pageCount, pages, undecoded, unreadable } = scanned.value;
  if (pageCount > 0 && pages.length + undecoded.length + unreadable === pageCount) {
    return { status: 'failed', error: createError('UnsupportedFormat', { detected: 'pdf', accepted: job.operation.accepts, feature: 'scanned-document' }) };
  }
  return undefined;
}

async function pdfToOffice(engines: Engines, job: ClaimedJob, to: OfficeFormat, call: EngineCall): Promise<Ending> {
  const document = new Uint8Array(await readFile(path.join(job.scratch, SCRATCH_INPUT)));
  const properties = await engines.structure.information({ document }, call);
  if (properties.status !== 'completed') return properties;
  const refusal = await allScanned(engines, job, document, call);
  if (refusal !== undefined) return refusal;
  const converted = await engines.converter.convert({ document, conversion: { from: 'pdf', to }, properties: properties.value }, call);
  if (converted.status !== 'completed') return converted;
  await writeFile(path.join(job.scratch, SCRATCH_OUTPUT), converted.value, { mode: 0o600 });
  return COMPLETED;
}

/**
 * PDF to Word: the layout engine reflows the document into HTML, and the office conversion
 * engine imports that as a Word document, whose core properties it writes from the PDF's own
 * (FR-201, FR-800). Two engines because neither does both: the one that reads structure
 * writes no office format, and the one that writes office formats reads no structure out of a
 * PDF — its own PDF import gives a page of positioned text boxes (OI-04).
 */
async function pdfToWord(engines: Engines, job: ClaimedJob, call: EngineCall): Promise<Ending> {
  const document = new Uint8Array(await readFile(path.join(job.scratch, SCRATCH_INPUT)));
  const properties = await engines.structure.information({ document }, call);
  if (properties.status !== 'completed') return properties;
  const refusal = await allScanned(engines, job, document, call);
  if (refusal !== undefined) return refusal;
  const reflowed = await engines.layout.reflow({ document }, call);
  if (reflowed.status !== 'completed') return reflowed;
  const converted = await engines.converter.convert(
    { document: reflowed.value, conversion: { from: 'html', to: 'docx' }, properties: properties.value },
    call,
  );
  if (converted.status !== 'completed') return converted;
  await writeFile(path.join(job.scratch, SCRATCH_OUTPUT), converted.value, { mode: 0o600 });
  return COMPLETED;
}

/**
 * PDF to Excel: the tables the layout engine recognises, one sheet each, named for the page
 * each is on. A document in which it recognises none is refused, not answered with an empty
 * workbook (FR-203).
 */
async function pdfToSpreadsheet(engines: Engines, job: ClaimedJob, call: EngineCall): Promise<Ending> {
  const document = new Uint8Array(await readFile(path.join(job.scratch, SCRATCH_INPUT)));
  const properties = await engines.structure.information({ document }, call);
  if (properties.status !== 'completed') return properties;
  const refusal = await allScanned(engines, job, document, call);
  if (refusal !== undefined) return refusal;
  const recognised = await engines.layout.tables({ document }, call);
  if (recognised.status !== 'completed') return recognised;
  const tables = sheetTables(recognised.value);
  if (tables.length === 0) {
    return { status: 'failed', error: createError('UnsupportedFormat', { detected: 'pdf', accepted: job.operation.accepts, feature: 'no-tables' }) };
  }
  const onPage = new Map<number, number>();
  const sheetNames = tables.map(({ pageNumber }) => {
    const table = (onPage.get(pageNumber) ?? 0) + 1;
    onPage.set(pageNumber, table);
    return interpolate(en['tool.pdf-to-excel.output.sheet-name'], { page: pageNumber, table });
  });
  const workbook = workbookOf({ tables, sheetNames, properties: properties.value });
  await writeFile(path.join(job.scratch, SCRATCH_OUTPUT), workbook, { mode: 0o600 });
  return COMPLETED;
}

/**
 * HTML to PDF: the job's address, or its markup, printed by the renderer; then what the
 * browser wrote about itself removed (FR-207, FR-801). The address was checked at submission
 * and is checked again, with everything the page asks for, by the renderer.
 */
async function htmlToPdf(engines: Engines, job: ClaimedJob, call: EngineCall): Promise<Ending> {
  const source = await renderSourceOf(job);
  const rendered = await engines.renderer.render(
    { source, pageSize: 'a4', orientation: 'portrait', backgrounds: true },
    call,
  );
  if (rendered.status !== 'completed') return rendered;
  const clean = await engines.structure.removeProvenance({ document: rendered.value }, call);
  if (clean.status !== 'completed') return clean;
  await writeFile(path.join(job.scratch, SCRATCH_OUTPUT), clean.value, { mode: 0o600 });
  return COMPLETED;
}

/** The address the job was given, if it was given one; otherwise its upload, as markup. */
async function renderSourceOf(job: ClaimedJob): Promise<RenderSource> {
  try {
    return { kind: 'address', url: await readFile(path.join(job.scratch, SCRATCH_ADDRESS), 'utf8') };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const markup = await readFile(path.join(job.scratch, SCRATCH_INPUT));
  return { kind: 'markup', html: new TextDecoder('utf-8').decode(markup) };
}

function execute(engines: Engines, job: ClaimedJob, call: EngineCall, report: Report): Promise<Ending> {
  const { execution } = job.operation;
  switch (execution.kind) {
    case 'program':
      return engines.sandbox.run({ scratch: job.scratch, program: execution.program }, call);
    case 'office-to-pdf':
      return officeToPdf(engines, job, call);
    case 'ocr-pdf':
      return ocrPdf(engines, job, call, report);
    case 'pdf-to-office':
      return pdfToOffice(engines, job, execution.to, call);
    case 'pdf-to-spreadsheet':
      return pdfToSpreadsheet(engines, job, call);
    case 'pdf-to-word':
      return pdfToWord(engines, job, call);
    case 'repair-pdf':
      return repairPdf(engines, job, call);
    case 'html-to-pdf':
      return htmlToPdf(engines, job, call);
    default: {
      // A kind added to `Execution` without a case here does not compile. At runtime,
      // `runJob` records the throw as `Internal`.
      const unhandled: never = execution;
      throw new TypeError(`unhandled execution: ${JSON.stringify(unhandled)}`);
    }
  }
}

/** Run one claimed job to its end, within `deadlineMs`, and record that end. Never throws. */
export async function runJob(
  jobs: JobService,
  engines: Engines,
  worker: string,
  job: ClaimedJob,
  deadlineMs: number,
): Promise<void> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), deadlineMs);
  try {
    // Recorded only while this worker holds the job and its clock has not run out; a count
    // that could not be recorded is dropped, never retried, since the next one supersedes it.
    const report: Report = (progress) => {
      if (deadline.signal.aborted) return;
      try {
        jobs.progress(job.id, worker, progress);
      } catch {
        // The store was busy: the job goes on, and its status shows the last count it took.
      }
    };
    const outcome = await execute(engines, job, { signal: deadline.signal }, report);
    if (outcome.status === 'completed') await jobs.complete(job.id, worker);
    else if (outcome.status === 'failed') await jobs.fail(job.id, worker, outcome.error);
    else if (deadline.signal.aborted) await jobs.fail(job.id, worker, createError('Timeout', { limitMs: deadlineMs }));
    else await jobs.fail(job.id, worker, createError('Internal', {}));
  } catch {
    await jobs.fail(job.id, worker, createError('Internal', {})).catch(() => false);
  } finally {
    clearTimeout(timer);
  }
}

export function startWorker(jobs: JobService, engines: Engines, settings: WorkerSettings): RunningWorker {
  const stopping = new AbortController();
  const running = new Set<Promise<void>>();

  const loop = async (): Promise<void> => {
    while (!stopping.signal.aborted) {
      if (running.size >= settings.concurrency) {
        await Promise.race([...running]);
        continue;
      }
      let job: ClaimedJob | undefined;
      try {
        job = jobs.claim(settings.workerId);
      } catch {
        job = undefined;
      }
      if (job === undefined) {
        await pause(settings.pollMs, stopping.signal);
        continue;
      }
      const task = runJob(jobs, engines, settings.workerId, job, settings.jobTimeoutMs).finally(() => running.delete(task));
      running.add(task);
    }
  };
  const looping = loop();

  return {
    async stop() {
      stopping.abort();
      await looping;
      await Promise.all([...running]);
    },
  };
}
