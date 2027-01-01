/**
 * The first conversions against the real engines, each engine program in a container of its
 * own (FR-202, FR-204, FR-206, FR-227) — through the same job pipeline a request takes.
 *
 * The metadata evidence FR-800 to FR-802 ask for is read from each output's object graph,
 * by qpdf, never from its bytes. LibreOffice stamps every PDF it writes with its name, its
 * version, the application that opened the input and the moment of conversion, in the
 * information dictionary and again in an XMP packet, and adds a trailer entry of its own;
 * what reaches the user must carry the input's own title, author, subject and keywords and
 * none of that.
 *
 * Runs where Docker and the engines image are present, which CI guarantees and checks.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LibreOfficeConverter, QpdfStructureTool, TesseractOcrEngine } from '@misterpdf/engines';
import { engineHosts, metadataGraph, PAGE_PIXELS, readDocument, renderPage, scanPdf } from '@misterpdf/engines/testing';

import { presentation, wordDocument } from '../../testing/documents.js';
import { fakeEngines, pieces, testService, type TestService } from '../../testing/service.js';
import { runJob, type Engines } from './worker.js';

const office = (await engineHosts('office-conversion')).find((host) => host.name === 'container');
const structure = (await engineHosts('pdf-structure')).find((host) => host.name === 'container');
const ocr = (await engineHosts('ocr')).find((host) => host.name === 'container');
const available = office?.executable !== undefined && structure?.executable !== undefined;
const recognisable = available && ocr?.executable !== undefined;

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

  it('refuses a document with no scanned pages, as the user will be told', async () => {
    const { ended, output } = await recognised(await scanOf('already searchable', {}, true));
    expect(ended).toMatchObject({
      ok: true,
      value: { status: 'failed', error: { kind: 'UnsupportedFormat', detail: { feature: 'no-scanned-pages' } } },
    });
    expect(output).toBeUndefined();
  }, JOB_MS);
});
