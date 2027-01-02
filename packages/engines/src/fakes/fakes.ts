/**
 * Fake adapters, one per capability, for testing code that calls an engine on a machine
 * that has none installed.
 *
 * A fake is not a stub that answers `completed` to everything. Each one applies the same
 * refusals its real counterpart applies — through the same shared functions, not a copy of
 * them — and returns a well-formed result, so a server tool tested against a fake meets the
 * failures it will meet in production. What a fake cannot do is the engine's actual work:
 * its PDFs are one blank-ish page, its recognised text is whatever it was told to find.
 *
 * Each also accepts `failWith`, which makes every call that passes the shared checks fail
 * with that error, so a caller can test how it handles a timeout or an engine crash without
 * contriving one. None of them starts a process: `inv-2-fakes-start-nothing` in
 * `.dependency-cruiser.cjs` fails the build if one can reach `src/process`.
 */

import { createHash } from 'node:crypto';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';

import { createError, type ToolError } from '@misterpdf/core';

import { allowlistOf, refusalFor } from '../capabilities/address-policy.js';
import {
  conversionRefusal,
  OFFICE_FORMATS,
  type Conversion,
  type ConversionRequest,
  type DocumentConverter,
} from '../capabilities/document-converter.js';
import { NO_PROPERTIES, type DocumentProperties } from '../capabilities/document-properties.js';
import type { EngineAvailability, EngineCall, EngineOutcome } from '../capabilities/engine.js';
import type { HtmlRenderer, RenderRequest } from '../capabilities/html-renderer.js';
import { SCRATCH_INPUT, SCRATCH_OUTPUT, type JobSandbox, type SandboxJob } from '../capabilities/job-sandbox.js';
import {
  recognitionRefusal,
  recognitionText,
  textLayerRefusal,
  type OcrEngine,
  type Recognition,
  type RecognitionLanguage,
  type RecognitionRequest,
  type RecognizedLine,
  type RecognizedParagraph,
  type TextLayerRequest,
} from '../capabilities/ocr-engine.js';
import {
  decryptionRefusal,
  encryptionRefusal,
  type DecryptionRequest,
  type EncryptionRequest,
  type OverlayRequest,
  type PdfStructureTool,
  type ScannedDocument,
  type StructureRequest,
} from '../capabilities/pdf-structure-tool.js';
import type { LayoutReader, LayoutRequest, RecognisedTable } from '../capabilities/layout-reader.js';
import { rasterRefusal, type PageImage, type PageRasterizer, type RasterRequest } from '../capabilities/page-rasterizer.js';
import { isEncryptedPdf } from '../inspection/encryption.js';
import { pngOf } from '../images/png.js';
import { onePagePdf } from './documents.js';

/** What every fake can be told. */
export interface FakeBehaviour {
  /** Fail every call that passes the shared checks with this, as a real engine might. */
  readonly failWith?: ToolError;
  /** What `availability()` reports. Available, by default. */
  readonly availability?: EngineAvailability;
}

const FAKE_VERSION: EngineAvailability = Object.freeze({ available: true, version: '0.0.0' });

/** The common shape of a fake call: cancelled, refused, scripted to fail, or done. */
function answer<T>(
  call: EngineCall,
  behaviour: FakeBehaviour,
  refusal: ToolError | undefined,
  produce: () => EngineOutcome<T>,
): Promise<EngineOutcome<T>> {
  if (call.signal.aborted) return Promise.resolve({ status: 'aborted' });
  if (refusal !== undefined) return Promise.resolve({ status: 'failed', error: refusal });
  if (behaviour.failWith !== undefined) return Promise.resolve({ status: 'failed', error: behaviour.failWith });
  return Promise.resolve(produce());
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const startsWithPdfHeader = (document: Uint8Array): boolean =>
  decoder.decode(document.subarray(0, 5)) === '%PDF-';

const corruptHeader = (): ToolError => createError('CorruptDocument', { stage: 'header' });

// ---------------------------------------------------------------------------------------
// DocumentConverter
// ---------------------------------------------------------------------------------------

/** Every direction there is: each office format to PDF and back. */
const EVERY_CONVERSION: readonly Conversion[] = [
  ...OFFICE_FORMATS.flatMap((format): Conversion[] => [
    { from: format, to: 'pdf' },
    { from: 'pdf', to: format },
  ]),
  { from: 'html', to: 'docx' },
];

/** Office Open XML and OpenDocument files are ZIPs; this is enough of one to be recognised. */
const ZIP_LOCAL_HEADER = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);

export interface FakeDocumentConverterOptions extends FakeBehaviour {
  /** The directions it offers. Every direction, by default. */
  readonly conversions?: readonly Conversion[];
}

export class FakeDocumentConverter implements DocumentConverter {
  readonly capability = 'office-conversion' as const;
  readonly conversions: readonly Conversion[];
  /** Every conversion asked for, in order, so a caller's test can see what it requested. */
  readonly requested: Conversion[] = [];
  /** The properties each conversion was handed to write, in the same order (FR-800). */
  readonly propertiesGiven: (DocumentProperties | undefined)[] = [];
  /** The document each conversion was handed, in the same order. */
  readonly documentsGiven: Uint8Array[] = [];

  constructor(private readonly options: FakeDocumentConverterOptions = {}) {
    this.conversions = options.conversions ?? EVERY_CONVERSION;
  }

  availability(): Promise<EngineAvailability> {
    return Promise.resolve(this.options.availability ?? FAKE_VERSION);
  }

  convert(request: ConversionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    this.requested.push(request.conversion);
    this.propertiesGiven.push(request.properties);
    this.documentsGiven.push(request.document);
    return answer(call, this.options, conversionRefusal(this, request), () => {
      if (request.conversion.from === 'pdf' && !startsWithPdfHeader(request.document)) {
        return { status: 'failed', error: corruptHeader() };
      }
      const value =
        request.conversion.to === 'pdf'
          ? onePagePdf(`converted from ${request.conversion.from}`)
          : new Uint8Array([...ZIP_LOCAL_HEADER, ...encoder.encode(`converted to ${request.conversion.to}`)]);
      return { status: 'completed', value };
    });
  }
}

// ---------------------------------------------------------------------------------------
// PdfStructureTool
// ---------------------------------------------------------------------------------------

/**
 * The fake's encryption: the document, followed by a comment carrying `/Encrypt` — so the
 * shared byte check sees it as encrypted, exactly as it would a real one — and digests of
 * the two passwords, so decryption can tell a right password from a wrong one. Nothing
 * about the document is hidden; this is a fake.
 */
const SEAL = '\n% /Encrypt fake '; // config-exempt: marker in a fake document, never parsed by a reader

const digest = (password: string): string => createHash('sha256').update(password).digest('hex');

function sealed(document: Uint8Array, request: EncryptionRequest): Uint8Array {
  const seal = `${SEAL}${digest(request.openPassword)} ${digest(request.permissionsPassword)}\n%%EOF\n`;
  return new Uint8Array([...document, ...encoder.encode(seal)]);
}

function unsealed(document: Uint8Array): { readonly body: Uint8Array; readonly digests: readonly string[] } | undefined {
  const text = decoder.decode(document);
  const at = text.lastIndexOf(SEAL);
  if (at === -1) return undefined;
  const digests = text.slice(at + SEAL.length).split('\n')[0]?.split(' ') ?? [];
  return { body: encoder.encode(text.slice(0, at)), digests };
}

export interface FakePdfStructureToolOptions extends FakeBehaviour {
  /** What `information` reads from the document. Nothing, by default. */
  readonly properties?: DocumentProperties;
  /**
   * What `scannedPages` finds. By default, one scanned page: the whole document is a picture,
   * which is what a suite exercising OCR usually wants to begin with.
   */
  readonly scanned?: ScannedDocument;
}

/** The smallest picture a recogniser could be handed: one white pixel, as PNG. */
const ONE_PIXEL = pngOf(new Uint8Array([0xff]), 1, 1, { kind: 'pixels', channels: 1, bitsPerComponent: 8 }, 300) ?? new Uint8Array();

export class FakePdfStructureTool implements PdfStructureTool {
  readonly capability = 'pdf-structure' as const;

  constructor(private readonly options: FakePdfStructureToolOptions = {}) {}

  availability(): Promise<EngineAvailability> {
    return Promise.resolve(this.options.availability ?? FAKE_VERSION);
  }

  encrypt(request: EncryptionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return answer(call, this.options, encryptionRefusal(request) ?? this.unlockedPdf(request.document), () => ({
      status: 'completed',
      value: sealed(request.document, request),
    }));
  }

  decrypt(request: DecryptionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    const refusal = decryptionRefusal(request) ?? (startsWithPdfHeader(request.document) ? undefined : corruptHeader());
    return answer(call, this.options, refusal, () => {
      const opened = unsealed(request.document);
      if (opened === undefined) return { status: 'completed', value: request.document };
      if (!opened.digests.includes(digest(request.password))) {
        const kind = request.password.length === 0 ? 'PasswordRequired' : 'PasswordIncorrect';
        return { status: 'failed', error: createError(kind, {}) };
      }
      return { status: 'completed', value: opened.body };
    });
  }

  /** Each document it was asked to repair, so a suite can show the step happened, and on what. */
  readonly repaired: Uint8Array[] = [];

  /** Returns the document unchanged, refusing what qpdf refuses: no header, or encrypted. */
  repair(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    this.repaired.push(request.document);
    return answer(call, this.options, this.unlockedPdf(request.document), () => ({ status: 'completed', value: request.document }));
  }

  linearize(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return answer(call, this.options, this.unlockedPdf(request.document), () => ({
      status: 'completed',
      value: request.document,
    }));
  }

  /**
   * Returns the document unchanged: a fake's documents carry no producer to remove. Each
   * document it was handed is kept, so a suite can show the step happened, and on what.
   */
  readonly provenanceRemovedFrom: Uint8Array[] = [];

  removeProvenance(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return answer(call, this.options, this.unlockedPdf(request.document), () => {
      this.provenanceRemovedFrom.push(request.document);
      return { status: 'completed', value: request.document };
    });
  }

  information(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<DocumentProperties>> {
    return answer(call, this.options, this.unlockedPdf(request.document), () => ({
      status: 'completed',
      value: this.options.properties ?? NO_PROPERTIES,
    }));
  }

  scannedPages(request: StructureRequest, call: EngineCall): Promise<EngineOutcome<ScannedDocument>> {
    return answer(call, this.options, this.unlockedPdf(request.document), () => ({
      status: 'completed',
      value: this.options.scanned ?? {
        pageCount: 1,
        pages: [{ pageNumber: 1, rotate: 0, image: ONE_PIXEL, format: 'png', dotsPerInch: 300 }],
        undecoded: [],
        unreadable: 0,
      },
    }));
  }

  /** Every overlay asked for, so a suite can see which pages were covered and with what. */
  readonly overlays: OverlayRequest[] = [];

  /** Returns the document with the layer's bytes appended: enough for a suite to see it happened. */
  overlayTextLayer(request: OverlayRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    const refusal =
      this.unlockedPdf(request.document) ??
      (request.pages.length === 0 ? createError('InvalidInput', { expectation: 'page-selection' }) : undefined);
    return answer(call, this.options, refusal, () => {
      this.overlays.push(request);
      return { status: 'completed', value: new Uint8Array([...request.document, ...request.layer]) };
    });
  }

  /** A document an operation other than decryption can work on: a PDF, not encrypted. */
  private unlockedPdf(document: Uint8Array): ToolError | undefined {
    if (!startsWithPdfHeader(document)) return corruptHeader();
    return isEncryptedPdf(document) ? createError('PasswordRequired', {}) : undefined;
  }
}

// ---------------------------------------------------------------------------------------
// OcrEngine
// ---------------------------------------------------------------------------------------

/** Width and height from a PNG's IHDR chunk, or from a JPEG's start-of-frame marker. */
function dimensionsOf(image: Uint8Array): { readonly width: number; readonly height: number } | undefined {
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  if (image.length >= 24 && decoder.decode(image.subarray(12, 16)) === 'IHDR') {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  for (let at = 2; at + 9 < image.length; at += 1) {
    const marker = image[at + 1] ?? 0;
    if (image[at] === 0xff && marker >= 0xc0 && marker <= 0xc3) {
      return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    }
  }
  return undefined;
}

export interface FakeOcrEngineOptions extends FakeBehaviour {
  readonly languages?: readonly RecognitionLanguage[];
  /** What it "recognises": lines, with a blank line between paragraphs. */
  readonly text?: string;
}

export class FakeOcrEngine implements OcrEngine {
  readonly capability = 'ocr' as const;
  readonly languages: readonly RecognitionLanguage[];

  constructor(private readonly options: FakeOcrEngineOptions = {}) {
    this.languages = options.languages ?? ['english', 'urdu'];
  }

  availability(): Promise<EngineAvailability> {
    return Promise.resolve(this.options.availability ?? FAKE_VERSION);
  }

  recognize(request: RecognitionRequest, call: EngineCall): Promise<EngineOutcome<Recognition>> {
    const dimensions = dimensionsOf(request.image);
    const refusal =
      recognitionRefusal(request, this.languages) ??
      (dimensions === undefined || dimensions.width === 0 || dimensions.height === 0
        ? createError('CorruptDocument', { stage: 'stream' })
        : undefined);
    return answer(call, this.options, refusal, () => ({
      status: 'completed',
      value: laidOut(this.options.text ?? 'recognised text', dimensions?.width ?? 1, dimensions?.height ?? 1),
    }));
  }

  /** Every text layer asked for, in order. */
  readonly layersRequested: TextLayerRequest[] = [];

  /** A one-page PDF per picture would be the real shape; one page saying what it is will do here. */
  textLayer(request: TextLayerRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return answer(call, this.options, textLayerRefusal(request, this.languages), () => {
      this.layersRequested.push(request);
      // Page by page, as the real engine reports it.
      const total = request.pages.length;
      for (let done = 1; done <= total; done += 1) call.onProgress?.({ done, total });
      return { status: 'completed', value: onePagePdf(`text layer for ${request.pages.length} pages`) };
    });
  }
}

/** Lay text out down the page, one line per line, as a page would carry it. */
function laidOut(text: string, widthPx: number, heightPx: number): Recognition {
  const blocks = text.split(/\n\s*\n/).map((block) => block.split('\n').filter((line) => line.trim().length > 0));
  const lineCount = Math.max(blocks.flat().length, 1);
  const lineHeight = 1 / (lineCount + 2);
  let row = 0;
  const paragraphs = blocks
    .filter((lines) => lines.length > 0)
    .map((lines): RecognizedParagraph => {
      const top = row;
      const recognisedLines = lines.map((line): RecognizedLine => {
        const bottomFraction = 1 - lineHeight * (row + 2);
        row += 1;
        const words = line.trim().split(/\s+/);
        const wordWidth = 0.8 / words.length;
        return {
          text: words.join(' '),
          box: { leftFraction: 0.1, bottomFraction, widthFraction: 0.8, heightFraction: lineHeight },
          words: words.map((word, index) => ({
            text: word,
            box: { leftFraction: 0.1 + wordWidth * index, bottomFraction, widthFraction: wordWidth, heightFraction: lineHeight },
            confidence: 0.9,
          })),
        };
      });
      return {
        text: recognisedLines.map((line) => line.text).join('\n'),
        box: {
          leftFraction: 0.1,
          bottomFraction: 1 - lineHeight * (row + 1),
          widthFraction: 0.8,
          heightFraction: lineHeight * (row - top),
        },
        lines: recognisedLines,
      };
    });
  return { text: recognitionText(paragraphs), widthPx, heightPx, paragraphs };
}

// ---------------------------------------------------------------------------------------
// HtmlRenderer
// ---------------------------------------------------------------------------------------

export interface FakeHtmlRendererOptions extends FakeBehaviour {
  readonly allowedHosts?: readonly string[];
}

/**
 * A rasteriser that draws every page as one white pixel — enough for a recogniser to be handed
 * a picture — and keeps every request, so a suite can see which pages it was asked to draw.
 */
export class FakePageRasterizer implements PageRasterizer {
  readonly capability = 'rasterize' as const;
  readonly requests: RasterRequest[] = [];

  constructor(private readonly options: FakeBehaviour = {}) {}

  availability(): Promise<EngineAvailability> {
    return Promise.resolve(this.options.availability ?? FAKE_VERSION);
  }

  renderPages(request: RasterRequest, call: EngineCall): Promise<EngineOutcome<readonly PageImage[]>> {
    const refusal = rasterRefusal(request) ?? (isEncryptedPdf(request.document) ? createError('PasswordRequired', {}) : undefined);
    return answer(call, this.options, refusal, () => {
      this.requests.push(request);
      return {
        status: 'completed',
        value: request.pages.map((page) => ({ ...page, image: ONE_PIXEL, format: 'png' as const, widthPx: 1, heightPx: 1 })),
      };
    });
  }
}

export interface FakeLayoutReaderOptions extends FakeBehaviour {
  /** The tables it "recognises" in every document. One two-by-two table, by default. */
  readonly tables?: readonly RecognisedTable[];
  /** Refuse a document with more pages than this, as the real adapter does. Unbounded, by default. */
  readonly maxPages?: number;
  /** The HTML it "reflows" every document into. A heading and a paragraph, by default. */
  readonly html?: string;
}

/** What the fake reflows every document into. */
export const FAKE_REFLOW = '<!DOCTYPE html><html><head><meta charset="UTF-8"/><title></title></head><body><h2>Heading</h2><p>Paragraph</p></body></html>';

/**
 * Pages in a test document, counted as page objects in its bytes. The suites' documents are
 * written without object streams, so this is exact for them, and it is all a fake needs.
 */
function pageCountOf(document: Uint8Array): number {
  return Buffer.from(document).toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
}

/** A two-column table with a header row and one row of figures. */
export const FAKE_TABLE: RecognisedTable = Object.freeze({
  pageNumber: 1,
  rows: 2,
  columns: 2,
  cells: [
    { row: 0, column: 0, rowSpan: 1, columnSpan: 1, text: 'Item', header: true },
    { row: 0, column: 1, rowSpan: 1, columnSpan: 1, text: 'Amount', header: true },
    { row: 1, column: 0, rowSpan: 1, columnSpan: 1, text: 'Total', header: false },
    { row: 1, column: 1, rowSpan: 1, columnSpan: 1, text: '1,234', header: false },
  ],
});

/**
 * A layout reader that finds the same tables in every PDF, and keeps every request. It reads
 * the page count the way the structure fake does, so the page limit is refused as the real
 * adapter refuses it.
 */
export class FakeLayoutReader implements LayoutReader {
  readonly capability = 'layout-analysis' as const;
  readonly requests: LayoutRequest[] = [];

  constructor(private readonly options: FakeLayoutReaderOptions = {}) {}

  availability(): Promise<EngineAvailability> {
    return Promise.resolve(this.options.availability ?? FAKE_VERSION);
  }

  tables(request: LayoutRequest, call: EngineCall): Promise<EngineOutcome<readonly RecognisedTable[]>> {
    return answer(call, this.options, this.refusal(request), () => {
      this.requests.push(request);
      return { status: 'completed', value: this.options.tables ?? [FAKE_TABLE] };
    });
  }

  reflow(request: LayoutRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    return answer(call, this.options, this.refusal(request), () => {
      this.requests.push(request);
      return { status: 'completed', value: encoder.encode(this.options.html ?? FAKE_REFLOW) };
    });
  }

  /** What the real adapter refuses: not a PDF, encrypted, or past the page limit. */
  private refusal(request: LayoutRequest): ToolError | undefined {
    return !startsWithPdfHeader(request.document)
      ? corruptHeader()
      : isEncryptedPdf(request.document)
        ? createError('PasswordRequired', {})
        : this.options.maxPages !== undefined && pageCountOf(request.document) > this.options.maxPages
          ? createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' })
          : undefined;
  }
}

export class FakeHtmlRenderer implements HtmlRenderer {
  readonly capability = 'html-render' as const;
  private readonly allowlist: ReadonlySet<string>;
  /** Every request it was handed, refused ones included, so a suite can see what it was asked. */
  readonly requests: RenderRequest[] = [];

  constructor(private readonly options: FakeHtmlRendererOptions = {}) {
    this.allowlist = allowlistOf(options.allowedHosts ?? []);
  }

  availability(): Promise<EngineAvailability> {
    return Promise.resolve(this.options.availability ?? FAKE_VERSION);
  }

  render(request: RenderRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>> {
    this.requests.push(request);
    const refusal =
      request.source.kind === 'address' && refusalFor(request.source.url, this.allowlist) !== undefined
        ? createError('InvalidInput', { expectation: 'web-address' })
        : undefined;
    return answer(call, this.options, refusal, () => ({
      status: 'completed',
      value: onePagePdf(`rendered ${request.source.kind}`),
    }));
  }
}

// ---------------------------------------------------------------------------------------
// JobSandbox
// ---------------------------------------------------------------------------------------

export interface FakeJobSandboxOptions extends FakeBehaviour {
  /**
   * What the fake does with a job instead of running its program. By default every
   * program is treated as the echo program: the input is copied to the output.
   */
  readonly behaviour?: 'echo' | 'hang' | 'no-output';
  /** The deadline a hanging job is failed at, as the real adapter's would be (FR-223). */
  readonly timeoutMs?: number;
}

/**
 * A sandbox that starts nothing. It reads and writes the job's scratch files directly, so
 * code that queues and runs jobs can be tested without a container runtime — and it is
 * worth nothing as isolation, which is why there is no way to configure a server to use it.
 */
export class FakeJobSandbox implements JobSandbox {
  readonly capability = 'isolation' as const;
  /** Every job it was given, in order. */
  readonly ran: SandboxJob[] = [];

  constructor(private readonly options: FakeJobSandboxOptions = {}) {}

  availability(): Promise<EngineAvailability> {
    return Promise.resolve(this.options.availability ?? FAKE_VERSION);
  }

  async run(job: SandboxJob, call: EngineCall): Promise<EngineOutcome<null>> {
    this.ran.push(job);
    if (this.options.behaviour === 'hang') return this.hang(call);
    return answer(call, this.options, undefined, () => ({ status: 'completed', value: null })).then(
      async (outcome) => {
        if (outcome.status !== 'completed' || this.options.behaviour === 'no-output') return outcome;
        await copyFile(path.join(job.scratch, SCRATCH_INPUT), path.join(job.scratch, SCRATCH_OUTPUT));
        return outcome;
      },
    );
  }

  reapStale(): Promise<EngineOutcome<number>> {
    return Promise.resolve({ status: 'completed', value: 0 });
  }

  private hang(call: EngineCall): Promise<EngineOutcome<null>> {
    const limitMs = this.options.timeoutMs ?? FAKE_HANG_LIMIT_MS;
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => resolve({ status: 'failed', error: createError('Timeout', { limitMs }) }),
        limitMs,
      );
      call.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve({ status: 'aborted' });
        },
        { once: true },
      );
    });
  }
}

/** A hanging fake job with no deadline configured fails at this one. */
const FAKE_HANG_LIMIT_MS = 1_000; // config-exempt: a fake's stand-in deadline, never a product limit
