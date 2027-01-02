/**
 * The conversions against the real engines, each engine program in a container of its
 * own (FR-201 to FR-206, FR-208, FR-210, FR-227) — through the same job pipeline a request takes.
 *
 * The metadata evidence FR-800 to FR-802 ask for is read from each output's object graph,
 * by qpdf, never from its bytes. LibreOffice stamps every PDF it writes with its name, its
 * version, the application that opened the input and the moment of conversion, in the
 * information dictionary and again in an XMP packet, and adds a trailer entry of its own;
 * what reaches the user must carry the input's own title, author, subject and keywords and
 * none of that.
 *
 * Runs where Docker and the engines image are present, and PDF to Word and PDF to Excel where the layout image
 * is too, which CI guarantees and checks.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createError } from '@misterpdf/core';
import {
  ALL_PERMISSIONS,
  ChromiumHtmlRenderer,
  DoclingLayoutEngine,
  LibreOfficeConverter,
  PdfiumRasterizer,
  QpdfStructureTool,
  TesseractOcrEngine,
} from '@misterpdf/engines';
import {
  DAMAGE_TITLE,
  damagedPdf,
  decodePng,
  DESCRIBING_PARTS,
  engineHosts,
  metadataGraph,
  packageParts,
  PAGE_PIXELS,
  readDocument,
  renderPage,
  scanPdf,
  toBilevel,
} from '@misterpdf/engines/testing';

import { pdfDocument, presentation, wordDocument } from '../../testing/documents.js';
import { fakeEngines, pieces, testService, type TestService } from '../../testing/service.js';
import { runJob, type Engines } from './worker.js';

const office = (await engineHosts('office-conversion')).find((host) => host.name === 'container');
const structure = (await engineHosts('pdf-structure')).find((host) => host.name === 'container');
const ocr = (await engineHosts('ocr')).find((host) => host.name === 'container');
const raster = (await engineHosts('rasterize')).find((host) => host.name === 'container');
const layout = (await engineHosts('layout-analysis')).find((host) => host.name === 'container');
const browser = (await engineHosts('html-render')).find((host) => host.name === 'container');
const available = office?.executable !== undefined && structure?.executable !== undefined;
const recognisable = available && ocr?.executable !== undefined && raster?.executable !== undefined;
const laidOut = available && layout?.executable !== undefined;

const JOB_MS = 120_000;
const CLIENT = 'ipv4 198.51.100.9'; // config-exempt: a documentation address (RFC 5737), the quota unit under test

describe.skipIf(!available)('office to PDF through the job pipeline, each engine in a container', () => {
  let workRoot = '';
  let service: TestService;
  let engines: Engines;

  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'api-conversions-'));
    service = testService({ now: Date.now, jobTimeoutMs: JOB_MS });
    const common = { workRoot, timeoutMs: JOB_MS };
    engines = fakeEngines({
      converter: new LibreOfficeConverter({ ...common, launcher: office?.launcher(workRoot) ?? fail(), executable: office?.executable ?? '' }),
      structure: new QpdfStructureTool({ ...common, launcher: structure?.launcher(workRoot) ?? fail(), executable: structure?.executable ?? '' }),
    });
  });
  afterAll(() => {
    service.dispose();
    rmSync(workRoot, { recursive: true, force: true });
  });

  function fail(): never {
    throw new Error('no container host');
  }

  /** Run one job through the pipeline and return its output. */
  async function converted(operation: string, bytes: Uint8Array): Promise<Uint8Array> {
    const submitted = await service.jobs.submit({ operation, client: CLIENT, content: pieces(bytes) });
    if (!submitted.ok) throw new Error(`refused: ${JSON.stringify(submitted.error)}`);
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, JOB_MS);
    const ended = service.jobs.status(job.id);
    expect(ended, JSON.stringify(ended)).toMatchObject({ ok: true, value: { status: 'completed' } });
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') throw new Error('no download');
    const output = new Uint8Array(readFileSync(download.value.file));
    await download.value.release();
    return output;
  }

  const graph = (document: Uint8Array) =>
    metadataGraph(structure?.launcher(workRoot) ?? fail(), structure?.executable ?? '', workRoot, document);

  /** FR-801 and FR-802: nothing about the software, and no date it made up, anywhere. */
  function expectNoProvenance(found: Awaited<ReturnType<typeof graph>>): void {
    for (const entry of ['/Producer', '/Creator', '/CreationDate', '/ModDate']) expect(found.info ?? {}).not.toHaveProperty(entry);
    expect(found.catalogHasMetadata).toBe(false);
    expect(found.anyXmpStream).toBe(false);
    expect(found.anyPageMetadata).toBe(false);
    expect(found.trailerKeys.filter((key) => !['/ID', '/Info', '/Root', '/Size'].includes(key))).toEqual([]);
  }

  it('converts a Word document, keeping its own title, author, subject and keywords and nothing LibreOffice added', async () => {
    const output = await converted(
      'word-to-pdf',
      wordDocument('quarterly report', {
        title: 'Quarterly Report',
        creator: 'Ayesha Khan',
        subject: 'Finance',
        keywords: 'q3, budget',
        created: '2024-03-05T09:00:00Z',
        modified: '2024-04-01T10:00:00Z',
      }),
    );
    expect(Buffer.from(output.subarray(0, 5)).toString()).toBe('%PDF-');
    const found = await graph(output);
    // FR-800: exactly the input's own entries. LibreOffice does not carry the input's
    // dates into the PDF — it writes the moment of conversion instead — and FR-802 forbids
    // that one, so the output has no dates at all.
    expect(found.info).toEqual({
      '/Title': 'u:Quarterly Report',
      '/Author': 'u:Ayesha Khan',
      '/Subject': 'u:Finance',
      '/Keywords': 'u:q3, budget',
    });
    expectNoProvenance(found);
  }, JOB_MS);

  it('converts a CSV spreadsheet, and the output says nothing about what made it', async () => {
    const output = await converted('excel-to-pdf', Buffer.from('city,population\nLahore,13000000\nKarachi,16000000\n'));
    expect(Buffer.from(output.subarray(0, 5)).toString()).toBe('%PDF-');
    expectNoProvenance(await graph(output));
  }, JOB_MS);

  it('converts a presentation, and the output says nothing about what made it', async () => {
    const output = await converted('powerpoint-to-pdf', presentation(['first slide', 'second slide']));
    expect(Buffer.from(output.subarray(0, 5)).toString()).toBe('%PDF-');
    expectNoProvenance(await graph(output));
  }, JOB_MS);
});

/**
 * OCR PDF through the job pipeline (FR-208): a scan made with the real renderer, found and
 * overlaid by the real qpdf and recognised by the real Tesseract, each in a container, in the
 * languages a deployment is configured with — English and Urdu together.
 */
describe.skipIf(!recognisable)('OCR PDF through the job pipeline, each engine in a container', () => {
  let workRoot = '';
  let service: TestService;
  let engines: Engines;

  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'api-ocr-'));
    service = testService({ now: Date.now, jobTimeoutMs: JOB_MS });
    const common = { workRoot, timeoutMs: JOB_MS };
    engines = fakeEngines({
      structure: new QpdfStructureTool({ ...common, launcher: structure?.launcher(workRoot) ?? fail(), executable: structure?.executable ?? '' }),
      ocr: new TesseractOcrEngine({
        ...common,
        launcher: ocr?.launcher(workRoot) ?? fail(),
        executable: ocr?.executable ?? '',
        languages: ['english', 'urdu'],
      }),
      rasterizer: new PdfiumRasterizer({
        ...common,
        launcher: raster?.launcher(workRoot) ?? fail(),
        executable: raster?.executable ?? '',
        maxPageBytes: 250_000_000, // config-exempt: the default API_MAX_DECOMPRESSED_MB, restated for the suite
      }),
      ocrLanguages: ['english', 'urdu'],
    });
  });
  afterAll(() => {
    service.dispose();
    rmSync(workRoot, { recursive: true, force: true });
  });

  function fail(): never {
    throw new Error('no container host');
  }

  /** Run one OCR job; how it ended, and its output if it completed. */
  async function recognised(bytes: Uint8Array) {
    const submitted = await service.jobs.submit({ operation: 'ocr-pdf', client: CLIENT, content: pieces(bytes) });
    if (!submitted.ok) throw new Error(`refused: ${JSON.stringify(submitted.error)}`);
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, JOB_MS);
    const ended = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') return { ended, output: undefined };
    const output = new Uint8Array(readFileSync(download.value.file));
    await download.value.release();
    return { ended, output };
  }

  /** One page picturing `text`; with `withText`, a page that also carries real text, as a searchable one does. */
  const scanOf = async (text: string, info: Readonly<Record<string, string>> = {}, withText = false) => {
    const page = await renderPage(office?.launcher(workRoot) ?? fail(), office?.executable ?? '', workRoot, text);
    return scanPdf([{ picture: { jpeg: page.jpeg, width: PAGE_PIXELS.width, height: PAGE_PIXELS.height, channels: 3 }, withText }], info);
  };
  const read = (document: Uint8Array) =>
    readDocument(structure?.launcher(workRoot) ?? fail(), structure?.executable ?? '', workRoot, document);

  it('makes an English scan searchable and keeps the document’s own title (FR-800)', async () => {
    const scan = await scanOf('Quarterly scan of invoices', { Title: 'Invoices' });
    const { ended, output } = await recognised(scan);
    expect(ended, JSON.stringify(ended)).toMatchObject({ ok: true, value: { status: 'completed' } });
    const before = await read(scan);
    const after = await read(output ?? fail());
    expect(after.invisibleText).toContain('Quarterly');
    expect(after.invisibleText).toContain('invoices');
    expect(after.info).toEqual(before.info);
    expect(Object.keys(after.info ?? {})).not.toContain('/Producer');
  }, JOB_MS);

  it('reads Urdu in the same run, with no language chosen', async () => {
    const { ended, output } = await recognised(await scanOf('پاکستان کی رپورٹ'));
    expect(ended, JSON.stringify(ended)).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect((await read(output ?? fail())).invisibleText).toContain('پاکستان');
  }, JOB_MS);

  it('makes a fax scan and a JBIG2 scan searchable, as office and archive scanners store them', async () => {
    const page = await renderPage(office?.launcher(workRoot) ?? fail(), office?.executable ?? '', workRoot, 'Minutes of the archive committee');
    const bilevel = toBilevel(decodePng(page.png));
    const scan = scanPdf([{ picture: bilevel, storedAs: 'fax' }, { picture: bilevel, storedAs: 'jbig2' }], { Title: 'Minutes' });
    const { ended, output } = await recognised(scan);
    expect(ended, JSON.stringify(ended)).toMatchObject({ ok: true, value: { status: 'completed' } });
    const after = await read(output ?? fail());
    expect(after.pageCount).toBe(2);
    expect(after.invisibleText.split('archive').length - 1).toBe(2);
    expect(after.info).toEqual((await read(scan)).info);
  }, JOB_MS);

  it('refuses a document with no scanned pages, as the user will be told', async () => {
    const { ended, output } = await recognised(await scanOf('already searchable', {}, true));
    expect(ended).toMatchObject({
      ok: true,
      value: { status: 'failed', error: { kind: 'UnsupportedFormat', detail: { feature: 'no-scanned-pages' } } },
    });
    expect(output).toBeUndefined();
  }, JOB_MS);
});

/**
 * PDF to PowerPoint through the job pipeline (FR-205): the real qpdf reads the document's
 * properties and finds any scans, and the real LibreOffice converts, each in a container.
 * Each output is read as the package it is, part by part, never searched as bytes.
 */
describe.skipIf(!available)('PDF to PowerPoint through the job pipeline, each engine in a container', () => {
  /** The product's default upload cap, `API_MAX_UPLOAD_MB=25` (FR-221). */
  const CAP_BYTES = 25 * 1_000_000; // config-exempt: the default cap, restated for a test of it
  /** And its default decompression allowance, `API_MAX_DECOMPRESSED_MB=250` (SEC-04), which a file at the cap must fit. */
  const DECOMPRESSED_BYTES = 250 * 1_000_000; // config-exempt: the default allowance, restated for a test at the cap
  let workRoot = '';
  let service: TestService;
  let engines: Engines;
  let structureTool: QpdfStructureTool;

  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'api-pdf-to-pptx-'));
    service = testService({
      now: Date.now,
      jobTimeoutMs: JOB_MS,
      maxUploadBytes: CAP_BYTES,
      decompression: { maxBytes: DECOMPRESSED_BYTES, maxArchiveDepth: 3, maxArchiveEntries: 1_000, maxPdfNesting: 100 },
    });
    const common = { workRoot, timeoutMs: JOB_MS };
    structureTool = new QpdfStructureTool({ ...common, launcher: structure?.launcher(workRoot) ?? fail(), executable: structure?.executable ?? '' });
    engines = fakeEngines({
      converter: new LibreOfficeConverter({ ...common, launcher: office?.launcher(workRoot) ?? fail(), executable: office?.executable ?? '' }),
      structure: structureTool,
    });
  });
  afterAll(() => {
    service.dispose();
    rmSync(workRoot, { recursive: true, force: true });
  });

  function fail(): never {
    throw new Error('no container host');
  }

  /** Run one job; how it ended or why it was refused, and the output's parts if it completed. */
  async function converted(bytes: Uint8Array) {
    const submitted = await service.jobs.submit({ operation: 'pdf-to-powerpoint', client: CLIENT, content: pieces(bytes) });
    if (!submitted.ok) return { error: submitted.error, parts: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, JOB_MS);
    const ended = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') {
      return { error: ended.ok && ended.value.status === 'failed' ? ended.value.error : undefined, parts: undefined };
    }
    expect(download.value.format).toBe('pptx');
    const output = new Uint8Array(readFileSync(download.value.file));
    await download.value.release();
    return { error: undefined, parts: packageParts(output) };
  }

  const slides = (parts: ReturnType<typeof packageParts>): string[] =>
    [...parts.keys()]
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]))
      .map((name) => parts.get(name)?.content.toString() ?? '');

  /** FR-801, FR-802: nothing that describes the package names software, and no entry is dated. */
  function expectNoProvenance(parts: ReturnType<typeof packageParts>): void {
    for (const [name, part] of parts) {
      if (DESCRIBING_PARTS.test(name)) expect(part.content.toString(), name).not.toMatch(/libreoffice|soffice|<Application>|<AppVersion>|<TotalTime>/i);
      expect([name, part.time, part.date]).toEqual([name, 0, 33]);
    }
  }

  const PIXELS = new Uint8Array(Array.from({ length: 16 * 16 * 3 }, (_, index) => (index * 37) % 256));

  it('converts a clean PDF, one slide per page, carrying its title, author, subject, keywords and dates (FR-800)', async () => {
    const { error, parts } = await converted(
      pdfDocument([{ text: ['Quarterly review', 'Revenue grew'] }, { text: ['Next steps'] }], {
        info: {
          Title: 'Quarterly Review',
          Author: 'Ayesha Khan',
          Subject: 'Finance',
          Keywords: 'q3, budget',
          CreationDate: "D:20240305140000+05'00'",
          ModDate: 'D:20240401100000Z',
          Producer: 'Some Other Program',
        },
      }),
    );
    expect(error).toBeUndefined();
    const found = parts ?? fail();
    const text = slides(found);
    expect(text).toHaveLength(2);
    expect(text[0]).toContain('Quarterly review');
    expect(text[1]).toContain('Next steps');
    const core = found.get('docProps/core.xml')?.content.toString() ?? '';
    expect(core).toContain('<dc:title>Quarterly Review</dc:title>');
    expect(core).toContain('<dc:creator>Ayesha Khan</dc:creator>');
    expect(core).toContain('<dc:subject>Finance</dc:subject>');
    expect(core).toContain('<cp:keywords>q3, budget</cp:keywords>');
    expect(core).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2024-03-05T09:00:00Z</dcterms:created>');
    expect(core).toContain('<dcterms:modified xsi:type="dcterms:W3CDTF">2024-04-01T10:00:00Z</dcterms:modified>');
    expect(core).not.toContain('Some Other Program');
    expectNoProvenance(found);
  }, JOB_MS);

  it('converts a PDF with no properties without inventing any, dates included (FR-802)', async () => {
    const { parts } = await converted(pdfDocument([{ text: ['untitled'] }]));
    const core = parts?.get('docProps/core.xml')?.content.toString() ?? fail();
    expect(core).not.toMatch(/dcterms:|dc:title|dc:creator/);
    expectNoProvenance(parts ?? fail());
  }, JOB_MS);

  it('converts a PDF with a table, every cell’s text arriving on the slide', async () => {
    const table = [
      ['Region', 'Q2', 'Q3'],
      ['North', '120', '135'],
      ['South', '98', '101'],
    ];
    const { error, parts } = await converted(pdfDocument([{ text: ['Results by region'], table }]));
    expect(error).toBeUndefined();
    const slide = slides(parts ?? fail())[0] ?? '';
    for (const cell of table.flat()) expect(slide).toContain(`>${cell}<`);
    expectNoProvenance(parts ?? fail());
  }, JOB_MS);

  it('converts a PDF with a picture, which arrives as a picture on its slide', async () => {
    const { error, parts } = await converted(pdfDocument([{ text: ['A picture'], picture: { pixels: PIXELS, columns: 16, rows: 16 } }]));
    expect(error).toBeUndefined();
    const found = parts ?? fail();
    expect([...found.keys()].some((name) => name.startsWith('ppt/media/'))).toBe(true);
    expect(slides(found)[0]).toContain('<p:pic>');
  }, JOB_MS);

  it.each([
    ['an opening password', 'open sesame'],
    ['only a permissions password', ''],
  ])('refuses a PDF protected with %s as needing its password', async (_, openPassword) => {
    const locked = await structureTool.encrypt(
      { document: pdfDocument([{ text: ['secret'] }]), openPassword, permissionsPassword: 'owner', permissions: ALL_PERMISSIONS },
      { signal: new AbortController().signal },
    );
    if (locked.status !== 'completed') throw new Error(JSON.stringify(locked));
    const { error, parts } = await converted(locked.value);
    expect(error).toEqual(createError('PasswordRequired', {}));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a corrupt PDF as corrupt, at upload or at conversion', async () => {
    const whole = pdfDocument([{ text: ['about to be cut short'] }]);
    const { error, parts } = await converted(Buffer.concat([whole.subarray(0, 200), Buffer.from('\u0000garbage', 'latin1')]));
    expect(error?.kind).toBe('CorruptDocument');
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a PDF whose every page is a scan, naming OCR as the way forward (OI-04)', async () => {
    const page = await renderPage(office?.launcher(workRoot) ?? fail(), office?.executable ?? '', workRoot, 'a scanned page');
    const scan = await scanPdf([{ picture: { jpeg: page.jpeg, width: PAGE_PIXELS.width, height: PAGE_PIXELS.height, channels: 3 }, withText: false }]);
    const { error, parts } = await converted(scan);
    expect(error).toEqual(createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'scanned-document' }));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('converts a PDF exactly at the 25 MB upload cap (FR-221, PR-09)', async () => {
    const atCap = pdfDocument([{ text: ['at the cap'] }, { text: ['second page'] }], { exactBytes: CAP_BYTES });
    expect(atCap.length).toBe(CAP_BYTES);
    const { error, parts } = await converted(atCap);
    expect(error).toBeUndefined();
    expect(slides(parts ?? fail())).toHaveLength(2);
  }, JOB_MS);
});

describe.skipIf(!laidOut)('PDF to Excel through the job pipeline, each engine in a container', () => {
  /** The product's default upload cap, `API_MAX_UPLOAD_MB=25` (FR-221). */
  const CAP_BYTES = 25 * 1_000_000; // config-exempt: the default cap, restated for a test of it
  /** And its default decompression allowance, `API_MAX_DECOMPRESSED_MB=250` (SEC-04). */
  const DECOMPRESSED_BYTES = 250 * 1_000_000; // config-exempt: the default allowance, restated for a test at the cap
  /** `ENGINE_LAYOUT_MAX_PAGES` and `ENGINE_LAYOUT_CPU_MILLIS` as `.env.example` sets them. */
  const MAX_PAGES = 15; // config-exempt: the default page limit, restated for a test under it
  const THREADS = 2; // config-exempt: the default allowance of two cores, restated
  let workRoot = '';
  let service: TestService;
  let engines: Engines;
  let structureTool: QpdfStructureTool;

  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'api-pdf-to-xlsx-'));
    service = testService({
      now: Date.now,
      jobTimeoutMs: JOB_MS,
      maxUploadBytes: CAP_BYTES,
      decompression: { maxBytes: DECOMPRESSED_BYTES, maxArchiveDepth: 3, maxArchiveEntries: 1_000, maxPdfNesting: 100 },
    });
    const common = { workRoot, timeoutMs: JOB_MS };
    structureTool = new QpdfStructureTool({ ...common, launcher: structure?.launcher(workRoot) ?? fail(), executable: structure?.executable ?? '' });
    engines = fakeEngines({
      structure: structureTool,
      layout: new DoclingLayoutEngine({
        ...common,
        launcher: layout?.launcher(workRoot) ?? fail(),
        executable: layout?.executable ?? '',
        maxPages: { tables: MAX_PAGES, reflow: MAX_PAGES },
        threads: THREADS,
      }),
    });
  });
  afterAll(() => {
    service.dispose();
    rmSync(workRoot, { recursive: true, force: true });
  });

  function fail(): never {
    throw new Error('no container host');
  }

  /** Run one job; how it ended or why it was refused, and the output's parts if it completed. */
  async function converted(bytes: Uint8Array) {
    const submitted = await service.jobs.submit({ operation: 'pdf-to-excel', client: CLIENT, content: pieces(bytes) });
    if (!submitted.ok) return { error: submitted.error, parts: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, JOB_MS);
    const ended = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') {
      return { error: ended.ok && ended.value.status === 'failed' ? ended.value.error : undefined, parts: undefined };
    }
    expect(download.value.format).toBe('xlsx');
    const output = new Uint8Array(readFileSync(download.value.file));
    await download.value.release();
    return { error: undefined, parts: packageParts(output) };
  }

  const part = (parts: ReturnType<typeof packageParts> | undefined, name: string): string => parts?.get(name)?.content.toString() ?? '';
  const sheetNames = (parts: ReturnType<typeof packageParts> | undefined): string[] =>
    [...part(parts, 'xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1] ?? '');
  /** Each cell of a sheet as its reference and what it holds: a number, or inline text. */
  const cellsOf = (sheet: string): Record<string, number | string> =>
    Object.fromEntries(
      [...sheet.matchAll(/<c r="([A-Z]+\d+)"[^>]*>(?:<v>([^<]*)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g)].map((match) => [
        match[1] ?? '',
        match[2] === undefined ? (match[3] ?? '') : Number(match[2]),
      ]),
    );

  /** FR-801, FR-802: no part that names a writer, and no entry dated. */
  function expectNoProvenance(parts: ReturnType<typeof packageParts>): void {
    expect([...parts.keys()]).not.toContain('docProps/app.xml');
    for (const [name, entry] of parts) {
      expect(entry.content.toString(), name).not.toMatch(/docling|openpyxl|libreoffice|<Application>/i);
      expect([name, entry.time, entry.date]).toEqual([name, 0, 33]);
    }
  }

  const TABLE = [
    ['Region', 'Units', 'Share'],
    ['North', '1,204', '41.5%'],
    ['South', '987', '34.0%'],
    ['East', '(12)', '24.5%'],
  ];

  it('converts a clean PDF with a table, figures as numbers, carrying its title, author and dates (FR-800)', async () => {
    const { error, parts } = await converted(
      pdfDocument([{ text: ['Units by region'], table: TABLE }], {
        info: { Title: 'Regional units', Author: 'Ayesha Khan', CreationDate: 'D:20261230163000Z', Producer: 'Some Other Program' },
      }),
    );
    expect(error).toBeUndefined();
    const found = parts ?? fail();
    expect(sheetNames(found)).toEqual(['Page 1 table 1']);
    expect(cellsOf(part(found, 'xl/worksheets/sheet1.xml'))).toEqual({
      A1: 'Region', B1: 'Units', C1: 'Share',
      A2: 'North', B2: 1204, C2: 0.415,
      A3: 'South', B3: 987, C3: 0.34,
      A4: 'East', B4: -12, C4: 0.245,
    });
    const core = part(found, 'docProps/core.xml');
    expect(core).toContain('<dc:title>Regional units</dc:title>');
    expect(core).toContain('<dc:creator>Ayesha Khan</dc:creator>');
    expect(core).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-30T16:30:00Z</dcterms:created>');
    expect(core).not.toContain('Some Other Program');
    expectNoProvenance(found);
  }, JOB_MS);

  it('converts a PDF with tables on two pages into two sheets, each named for its page', async () => {
    const { error, parts } = await converted(
      pdfDocument([
        { text: ['First quarter'], table: TABLE },
        { text: ['Second quarter'], table: TABLE },
      ]),
    );
    expect(error).toBeUndefined();
    expect(sheetNames(parts)).toEqual(['Page 1 table 1', 'Page 2 table 1']);
  }, JOB_MS);

  it('converts a PDF with a picture beside its table, the table a sheet and the picture left out', async () => {
    const pixels = new Uint8Array(Array.from({ length: 16 * 16 * 3 }, (_, index) => (index * 37) % 256));
    const { error, parts } = await converted(pdfDocument([{ text: ['Units by region'], table: TABLE, picture: { pixels, columns: 16, rows: 16 } }]));
    expect(error).toBeUndefined();
    expect(sheetNames(parts)).toEqual(['Page 1 table 1']);
    expect(cellsOf(part(parts, 'xl/worksheets/sheet1.xml'))['B2']).toBe(1204);
  }, JOB_MS);

  it('refuses a PDF with no table in it, rather than deliver an empty workbook', async () => {
    const { error, parts } = await converted(pdfDocument([{ text: ['Dear customer', 'Thank you for your order'] }]));
    expect(error).toEqual(createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'no-tables' }));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a password-protected PDF as needing its password', async () => {
    const locked = await structureTool.encrypt(
      { document: pdfDocument([{ table: TABLE }]), openPassword: 'open sesame', permissionsPassword: 'owner', permissions: ALL_PERMISSIONS },
      { signal: new AbortController().signal },
    );
    if (locked.status !== 'completed') throw new Error(JSON.stringify(locked));
    const { error, parts } = await converted(locked.value);
    expect(error).toEqual(createError('PasswordRequired', {}));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a corrupt PDF as corrupt, at upload or at conversion', async () => {
    const whole = pdfDocument([{ table: TABLE }]);
    const { error, parts } = await converted(Buffer.concat([whole.subarray(0, 200), Buffer.from('\u0000garbage', 'latin1')]));
    expect(error?.kind).toBe('CorruptDocument');
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a PDF whose every page is a scan, naming OCR as the way forward', async () => {
    const picture = { width: 8, height: 8, channels: 1, bitsPerComponent: 8, data: new Uint8Array(64).fill(200) } as const;
    const { error, parts } = await converted(scanPdf([{ picture }]));
    expect(error).toEqual(createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'scanned-document' }));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('converts a PDF exactly at the 25 MB upload cap (FR-221, PR-09)', async () => {
    const atCap = pdfDocument([{ text: ['at the cap'], table: TABLE }], { exactBytes: CAP_BYTES });
    expect(atCap.length).toBe(CAP_BYTES);
    const { error, parts } = await converted(atCap);
    expect(error).toBeUndefined();
    expect(sheetNames(parts)).toEqual(['Page 1 table 1']);
  }, JOB_MS);
});

describe.skipIf(!laidOut)('PDF to Word through the job pipeline, each engine in a container', () => {
  /** The product's default upload cap, `API_MAX_UPLOAD_MB=25` (FR-221). */
  const CAP_BYTES = 25 * 1_000_000; // config-exempt: the default cap, restated for a test of it
  /** And its default decompression allowance, `API_MAX_DECOMPRESSED_MB=250` (SEC-04). */
  const DECOMPRESSED_BYTES = 250 * 1_000_000; // config-exempt: the default allowance, restated for a test at the cap
  /** `ENGINE_LAYOUT_REFLOW_MAX_PAGES` and `ENGINE_LAYOUT_CPU_MILLIS` as `.env.example` sets them. */
  const MAX_PAGES = 60; // config-exempt: the default page limit, restated for a test of it
  const THREADS = 2; // config-exempt: the default allowance of two cores, restated
  let workRoot = '';
  let service: TestService;
  let engines: Engines;
  let structureTool: QpdfStructureTool;

  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'api-pdf-to-docx-'));
    service = testService({
      now: Date.now,
      jobTimeoutMs: JOB_MS,
      maxUploadBytes: CAP_BYTES,
      decompression: { maxBytes: DECOMPRESSED_BYTES, maxArchiveDepth: 3, maxArchiveEntries: 1_000, maxPdfNesting: 100 },
    });
    const common = { workRoot, timeoutMs: JOB_MS };
    structureTool = new QpdfStructureTool({ ...common, launcher: structure?.launcher(workRoot) ?? fail(), executable: structure?.executable ?? '' });
    engines = fakeEngines({
      structure: structureTool,
      converter: new LibreOfficeConverter({ ...common, launcher: office?.launcher(workRoot) ?? fail(), executable: office?.executable ?? '' }),
      layout: new DoclingLayoutEngine({
        ...common,
        launcher: layout?.launcher(workRoot) ?? fail(),
        executable: layout?.executable ?? '',
        // PDF to Excel's limit is not under test here; it is held apart from this one.
        maxPages: { tables: 1, reflow: MAX_PAGES },
        threads: THREADS,
      }),
    });
  });
  afterAll(() => {
    service.dispose();
    rmSync(workRoot, { recursive: true, force: true });
  });

  function fail(): never {
    throw new Error('no container host');
  }

  /** Run one job; how it ended or why it was refused, and the output's parts if it completed. */
  async function converted(bytes: Uint8Array) {
    const submitted = await service.jobs.submit({ operation: 'pdf-to-word', client: CLIENT, content: pieces(bytes) });
    if (!submitted.ok) return { error: submitted.error, parts: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, JOB_MS);
    const ended = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') {
      return { error: ended.ok && ended.value.status === 'failed' ? ended.value.error : undefined, parts: undefined };
    }
    expect(download.value.format).toBe('docx');
    const output = new Uint8Array(readFileSync(download.value.file));
    await download.value.release();
    return { error: undefined, parts: packageParts(output) };
  }

  const part = (parts: ReturnType<typeof packageParts> | undefined, name: string): string => parts?.get(name)?.content.toString() ?? '';
  /** The body's text, run by run, as a reader of the document sees it. */
  const bodyText = (parts: ReturnType<typeof packageParts> | undefined): string =>
    [...part(parts, 'word/document.xml').matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1] ?? '').join(' ');

  /** FR-801, FR-802: nothing that describes the package names software, and no entry is dated. */
  function expectNoProvenance(parts: ReturnType<typeof packageParts>): void {
    for (const [name, entry] of parts) {
      if (DESCRIBING_PARTS.test(name)) expect(entry.content.toString(), name).not.toMatch(/docling|libreoffice|soffice|<Application>|<AppVersion>|<TotalTime>/i);
      expect([name, entry.time, entry.date]).toEqual([name, 0, 33]);
    }
  }

  const TABLE = [
    ['Region', 'Units', 'Share'],
    ['North', '1,204', '41.5%'],
    ['South', '987', '34.0%'],
  ];

  it('converts a clean PDF into editable text, carrying its title, author and dates (FR-800)', async () => {
    const { error, parts } = await converted(
      pdfDocument([{ text: ['Dear customer', 'Thank you for your order, which will arrive on Tuesday.'] }, { text: ['Terms of delivery', 'Returns are accepted within thirty days.'] }], {
        info: { Title: 'Order letter', Author: 'Ayesha Khan', CreationDate: 'D:20261230163000Z', Producer: 'Some Other Program' },
      }),
    );
    expect(error).toBeUndefined();
    const found = parts ?? fail();
    const text = bodyText(found);
    for (const words of ['Dear customer', 'Thank you for your order', 'Terms of delivery', 'Returns are accepted within thirty days.']) expect(text, words).toContain(words);
    expect(text.indexOf('Dear customer')).toBeLessThan(text.indexOf('Terms of delivery'));
    // Flowing paragraphs, not the positioned text boxes a PDF import draws (OI-04).
    expect(part(found, 'word/document.xml')).not.toMatch(/<wps:txbx|<w:framePr|<v:textbox/);
    const core = part(found, 'docProps/core.xml');
    expect(core).toContain('<dc:title>Order letter</dc:title>');
    expect(core).toContain('<dc:creator>Ayesha Khan</dc:creator>');
    expect(core).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-30T16:30:00Z</dcterms:created>');
    expect(core).not.toContain('Some Other Program');
    expectNoProvenance(found);
  }, JOB_MS);

  it('converts a PDF with a table into a Word table, every cell\u2019s text in it', async () => {
    const { error, parts } = await converted(pdfDocument([{ text: ['Units by region'], table: TABLE }]));
    expect(error).toBeUndefined();
    const document = part(parts, 'word/document.xml');
    expect(document).toContain('<w:tbl>');
    const table = /<w:tbl>.*<\/w:tbl>/s.exec(document)?.[0] ?? '';
    for (const cell of TABLE.flat()) expect(table, cell).toContain(`>${cell}<`);
  }, JOB_MS);

  it('converts a PDF with a picture, which arrives as a picture in the document', async () => {
    const pixels = new Uint8Array(Array.from({ length: 64 * 64 * 3 }, (_, index) => (index * 37) % 256));
    const { error, parts } = await converted(pdfDocument([{ text: ['The chart below'], picture: { pixels, columns: 64, rows: 64 } }]));
    expect(error).toBeUndefined();
    expect([...(parts ?? fail()).keys()].filter((name) => name.startsWith('word/media/')).length).toBeGreaterThan(0);
    expect(part(parts, 'word/document.xml')).toContain('<w:drawing>');
    expect(bodyText(parts)).toContain('The chart below');
  }, JOB_MS);

  it('converts a document of running text at the page limit inside the job deadline (FR-223)', async () => {
    const pages = Array.from({ length: MAX_PAGES }, (_, index) => ({
      text: [`Chapter ${String(index + 1)}`, 'The committee met twice this quarter and agreed the budget for the coming year.'],
    }));
    const started = Date.now();
    const { error, parts } = await converted(pdfDocument(pages));
    expect(error).toBeUndefined();
    const text = bodyText(parts);
    expect(text).toContain('Chapter 1');
    expect(text).toContain(`Chapter ${String(MAX_PAGES)}`);
    expect(Date.now() - started).toBeLessThan(JOB_MS);
  }, JOB_MS);

  it('refuses a document past the page limit, before the layout engine reads it', async () => {
    const { error, parts } = await converted(pdfDocument(Array.from({ length: MAX_PAGES + 1 }, (_, index) => ({ text: [`Page ${String(index + 1)}`] }))));
    expect(error).toEqual(createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' }));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a password-protected PDF as needing its password', async () => {
    const locked = await structureTool.encrypt(
      { document: pdfDocument([{ text: ['private'] }]), openPassword: 'open sesame', permissionsPassword: 'owner', permissions: ALL_PERMISSIONS },
      { signal: new AbortController().signal },
    );
    if (locked.status !== 'completed') throw new Error(JSON.stringify(locked));
    const { error, parts } = await converted(locked.value);
    expect(error).toEqual(createError('PasswordRequired', {}));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a corrupt PDF as corrupt, at upload or at conversion', async () => {
    const whole = pdfDocument([{ text: ['about to be cut short'] }]);
    const { error, parts } = await converted(Buffer.concat([whole.subarray(0, 200), Buffer.from('\u0000garbage', 'latin1')]));
    expect(error?.kind).toBe('CorruptDocument');
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('refuses a PDF whose every page is a scan, naming OCR as the way forward', async () => {
    const picture = { width: 8, height: 8, channels: 1, bitsPerComponent: 8, data: new Uint8Array(64).fill(200) } as const;
    const { error, parts } = await converted(scanPdf([{ picture }]));
    expect(error).toEqual(createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'scanned-document' }));
    expect(parts).toBeUndefined();
  }, JOB_MS);

  it('converts a PDF exactly at the 25 MB upload cap (FR-221, PR-09)', async () => {
    const atCap = pdfDocument([{ text: ['at the cap'] }, { text: ['second page'] }], { exactBytes: CAP_BYTES });
    expect(atCap.length).toBe(CAP_BYTES);
    const { error, parts } = await converted(atCap);
    expect(error).toBeUndefined();
    expect(bodyText(parts)).toContain('second page');
  }, JOB_MS);
});

describe.skipIf(structure?.executable === undefined)('Repair PDF through the job pipeline, the structure engine in a container', () => {
  /** The product's default upload cap, `API_MAX_UPLOAD_MB=25` (FR-221). */
  const CAP_BYTES = 25 * 1_000_000; // config-exempt: the default cap, restated for a test of it
  const DECOMPRESSED_BYTES = 250 * 1_000_000; // config-exempt: the default allowance, restated for a test at the cap
  let workRoot = '';
  let service: TestService;
  let engines: Engines;
  let structureTool: QpdfStructureTool;

  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'api-repair-'));
    service = testService({
      now: Date.now,
      jobTimeoutMs: JOB_MS,
      maxUploadBytes: CAP_BYTES,
      decompression: { maxBytes: DECOMPRESSED_BYTES, maxArchiveDepth: 3, maxArchiveEntries: 1_000, maxPdfNesting: 100 },
    });
    structureTool = new QpdfStructureTool({ workRoot, timeoutMs: JOB_MS, launcher: structure?.launcher(workRoot) ?? fail(), executable: structure?.executable ?? '' });
    engines = fakeEngines({ structure: structureTool });
  });
  afterAll(() => {
    service.dispose();
    rmSync(workRoot, { recursive: true, force: true });
  });

  function fail(): never {
    throw new Error('no container host');
  }

  async function repaired(bytes: Uint8Array) {
    const submitted = await service.jobs.submit({ operation: 'repair-pdf', client: CLIENT, content: pieces(bytes) });
    if (!submitted.ok) return { error: submitted.error, output: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, JOB_MS);
    const ended = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') {
      return { error: ended.ok && ended.value.status === 'failed' ? ended.value.error : undefined, output: undefined };
    }
    expect(download.value.format).toBe('pdf');
    const output = new Uint8Array(readFileSync(download.value.file));
    await download.value.release();
    return { error: undefined, output };
  }

  const read = (document: Uint8Array) => readDocument(structure?.launcher(workRoot) ?? fail(), structure?.executable ?? '', workRoot, document);

  it.each([
    ['stale cross-reference offsets', 'stale-offsets', 3],
    ['every object moved', 'shifted', 3],
    ['no cross-reference table or trailer', 'no-trailer', 3],
    ['the end cut off', 'truncated', 1],
  ] as const)('repairs a PDF with %s, keeping every page that survived', async (_, damage, pages) => {
    const { error, output } = await repaired(damagedPdf(damage));
    expect(error).toBeUndefined();
    expect((await read(output ?? fail())).pageCount).toBe(pages);
  }, JOB_MS);

  it('keeps the document\u2019s own title when its trailer survived (FR-800)', async () => {
    const { output } = await repaired(damagedPdf('stale-offsets'));
    expect((await read(output ?? fail())).info).toEqual({ '/Title': `u:${DAMAGE_TITLE}` });
  }, JOB_MS);

  it('fails a PDF with nothing left to rebuild as corrupt', async () => {
    const { error, output } = await repaired(damagedPdf('unrecoverable'));
    expect(error?.kind).toBe('CorruptDocument');
    expect(output).toBeUndefined();
  }, JOB_MS);

  it('refuses a password-protected PDF as needing its password', async () => {
    const locked = await structureTool.encrypt(
      { document: pdfDocument([{ text: ['private'] }]), openPassword: 'open sesame', permissionsPassword: 'owner', permissions: ALL_PERMISSIONS },
      { signal: new AbortController().signal },
    );
    if (locked.status !== 'completed') throw new Error(JSON.stringify(locked));
    const { error } = await repaired(locked.value);
    expect(error).toEqual(createError('PasswordRequired', {}));
  }, JOB_MS);

  it('repairs a PDF exactly at the 25 MB upload cap (FR-221, PR-09)', async () => {
    const atCap = pdfDocument([{ text: ['at the cap'] }, { text: ['second page'] }], { exactBytes: CAP_BYTES });
    expect(atCap.length).toBe(CAP_BYTES);
    const { error, output } = await repaired(atCap);
    expect(error).toBeUndefined();
    expect((await read(output ?? fail())).pageCount).toBe(2);
  }, JOB_MS);
});

/*
 * SEC-06 through the whole pipeline: submission, queue, worker, a real browser in a
 * container, the egress guard, the structure engine. The test server stands in for the
 * public internet and for the metadata service at once — every connection the guard allows
 * is routed to it, whatever address it was checked against — so a request the guard wrongly
 * allowed arrives there and is counted, rather than failing somewhere out of sight.
 */
const LOOPBACK = '127.0.0.1'; // config-exempt: SEC-06 test, where the test server listens
const METADATA = '169.254.169.254'; // config-exempt: SEC-06 test, the cloud metadata address the guard must refuse
const PUBLIC = '93.184.216.34'; // config-exempt: SEC-06 test, a public answer the test route sends to a local server

describe.skipIf(browser?.executable === undefined || structure?.executable === undefined)(
  'HTML to PDF through the job pipeline, the browser and the structure engine in containers (FR-207, SEC-06)',
  () => {
    const ALLOWED = ['public.example', 'internal.example', LOOPBACK, '10.0.0.1', '192.168.1.1', METADATA]; // config-exempt: SEC-06 test, an allowlist naming private addresses that must still be refused
    const NAMES: Readonly<Record<string, readonly string[]>> = {
      'public.example': [PUBLIC],
      'internal.example': ['10.0.0.1'], // config-exempt: SEC-06 test, a private answer the guard must refuse
    };
    const PAGES: Readonly<Record<string, { status: number; headers: Record<string, string>; body: string }>> = {
      '/report': {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: '<!doctype html><title>Report</title><h1>quarterly figures</h1>',
      },
      '/redirect-to-metadata': { status: 302, headers: { location: `http://${METADATA}/latest/meta-data/` }, body: '' },
    };

    let workRoot = '';
    let service: TestService;
    let engines: Engines;
    let server: Server;
    let port = 0;
    let paths: string[] = [];

    beforeAll(async () => {
      workRoot = mkdtempSync(path.join(tmpdir(), 'api-html-'));
      server = createServer((request, response) => {
        const requested = request.url ?? '';
        paths.push(requested);
        const page = PAGES[requested];
        response.writeHead(page?.status ?? 404, page?.headers ?? {});
        response.end(page?.body ?? '');
      });
      await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
      port = (server.address() as AddressInfo).port;
      service = testService({ now: Date.now, jobTimeoutMs: JOB_MS, renderAllowedHosts: ALLOWED });
      const common = { workRoot, timeoutMs: JOB_MS };
      engines = fakeEngines({
        structure: new QpdfStructureTool({ ...common, launcher: structure?.launcher(workRoot) ?? fail(), executable: structure?.executable ?? '' }),
        renderer: new ChromiumHtmlRenderer({
          ...common,
          launcher: browser?.launcher(workRoot) ?? fail(),
          executable: browser?.executable ?? '',
          allowedHosts: ALLOWED,
          maxFetchBytes: 20 * 1_000_000,
          maxRequests: 200,
          resolve: (host) => {
            const found = NAMES[host];
            return found === undefined ? Promise.reject(new Error('not-found')) : Promise.resolve(found);
          },
          route: () => ({ address: LOOPBACK, port }),
        }),
      });
    });
    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      service.dispose();
      rmSync(workRoot, { recursive: true, force: true });
    });

    function fail(): never {
      throw new Error('no container host');
    }

    /** What the page asked for; the browser also asks every site for its icon. */
    const pagePaths = (): string[] => paths.filter((requested) => requested !== '/favicon.ico');

    type Submitted = { readonly address: string } | { readonly markup: string };

    async function rendered(input: Submitted) {
      paths = [];
      const submitted = await service.jobs.submit(
        'address' in input
          ? { operation: 'html-to-pdf', client: CLIENT, address: input.address }
          : { operation: 'html-to-pdf', client: CLIENT, content: pieces(Buffer.from(input.markup)) },
      );
      if (!submitted.ok) return { refused: submitted.error, error: undefined, output: undefined };
      const job = service.jobs.claim('worker-a');
      if (job === undefined) throw new Error('nothing to claim');
      await runJob(service.jobs, engines, 'worker-a', job, JOB_MS);
      const ended = service.jobs.status(job.id);
      const download = await service.jobs.openDownload(submitted.value.downloadToken);
      if (!download.ok || download.value.kind !== 'ready') {
        return { refused: undefined, error: ended.ok && ended.value.status === 'failed' ? ended.value.error : undefined, output: undefined };
      }
      const output = new Uint8Array(readFileSync(download.value.file));
      await download.value.release();
      return { refused: undefined, error: undefined, output };
    }

    const refusedAddress = createError('InvalidInput', { expectation: 'web-address' });
    const graph = (document: Uint8Array) =>
      metadataGraph(structure?.launcher(workRoot) ?? fail(), structure?.executable ?? '', workRoot, document);

    it('renders pasted markup to a PDF that says nothing about the browser (FR-801, FR-802)', async () => {
      const { error, output } = await rendered({ markup: '<!doctype html><h1>pasted markup</h1>' });
      expect(error).toBeUndefined();
      expect(Buffer.from(output ?? fail()).subarray(0, 5).toString()).toBe('%PDF-');
      const found = await graph(output ?? fail());
      for (const entry of ['/Producer', '/Creator', '/CreationDate', '/ModDate']) expect(found.info ?? {}).not.toHaveProperty(entry);
      expect(found.anyXmpStream).toBe(false);
    }, JOB_MS);

    it('renders an allowlisted public address, fetched through the guard', async () => {
      const { error, output } = await rendered({ address: 'http://public.example/report' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      expect(error).toBeUndefined();
      expect(Buffer.from(output ?? fail()).subarray(0, 5).toString()).toBe('%PDF-');
      expect(pagePaths()).toEqual(['/report']);
    }, JOB_MS);

    it.each([
      ['127.0.0.1', `http://${LOOPBACK}/`], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      ['10.0.0.1', 'http://10.0.0.1/'], // config-exempt: SEC-06 test, a private address that must be refused
      ['192.168.1.1', 'http://192.168.1.1/'], // config-exempt: SEC-06 test, a private address that must be refused
      ['169.254.169.254', `http://${METADATA}/latest/meta-data/`], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ])('refuses %s at submission, though allowlisted, and nothing is queued or fetched', async (_case, address) => {
      const { refused } = await rendered({ address });
      expect(refused).toEqual(refusedAddress);
      expect(service.jobs.claim('worker-a')).toBeUndefined();
      expect(paths).toEqual([]);
    }, JOB_MS);

    it('fails the job of a public URL that 302-redirects to 169.254.169.254, which is never asked', async () => {
      const { error, output } = await rendered({ address: 'http://public.example/redirect-to-metadata' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      expect(error).toEqual(refusedAddress);
      expect(output).toBeUndefined();
      expect(pagePaths()).toEqual(['/redirect-to-metadata']);
    }, JOB_MS);

    it('fails the job of a DNS name that resolves to a private address, and fetches nothing', async () => {
      const { error, output } = await rendered({ address: 'http://internal.example/' }); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      expect(error).toEqual(refusedAddress);
      expect(output).toBeUndefined();
      expect(paths).toEqual([]);
    }, JOB_MS);
  },
);
