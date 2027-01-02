/**
 * The conversions of the FR-200 series through the job pipeline, with fake engines: what a
 * conversion accepts, what it asks the engines for, and how each way it can end is
 * recorded. On any machine. The same pipeline against the real engines, each in a
 * container, is `conversions.container.test.ts`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createError } from '@misterpdf/core';
import type { DocumentConverter, EngineOutcome, W3cDate } from '@misterpdf/engines';
import {
  FAKE_REFLOW,
  FAKE_TABLE,
  FakeDocumentConverter,
  FakeHtmlRenderer,
  FakeLayoutReader,
  FakeOcrEngine,
  FakePageRasterizer,
  FakePdfStructureTool,
} from '@misterpdf/engines/fakes';
import { packageParts } from '@misterpdf/engines/testing';

import { docx, pdf, pdfDocument, presentation } from '../../testing/documents.js';
import { fakeEngines, pieces, testService, type TestService } from '../../testing/service.js';
import type { JobService } from './service.js';
import { runJob, type Engines } from './worker.js';

let service: TestService | undefined;
afterEach(() => service?.dispose());

const CLIENT = 'ipv4 198.51.100.7'; // config-exempt: a documentation address (RFC 5737), the quota unit under test
const DEADLINE_MS = 60_000;

async function submit(jobs: JobService, operation: string, bytes: Uint8Array) {
  return jobs.submit({ operation, client: CLIENT, content: pieces(bytes) });
}

/** Submit, claim and run one job with these engines; its final status and its output, if any. */
async function convert(operation: string, bytes: Uint8Array, engines: Engines, deadlineMs = DEADLINE_MS) {
  service = testService({ now: Date.now });
  const submitted = await submit(service.jobs, operation, bytes);
  if (!submitted.ok) throw new Error(`refused: ${JSON.stringify(submitted.error)}`);
  const job = service.jobs.claim('worker-a');
  if (job === undefined) throw new Error('nothing to claim');
  await runJob(service.jobs, engines, 'worker-a', job, deadlineMs);
  const status = service.jobs.status(job.id);
  const download = await service.jobs.openDownload(submitted.value.downloadToken);
  let output: Buffer | undefined;
  if (download.ok && download.value.kind === 'ready') {
    output = await readFile(download.value.file);
    await download.value.release();
  }
  return { job, status, output };
}

describe('office to PDF conversions (FR-202, FR-204, FR-206)', () => {
  it('converts a Word document, then removes what the converter wrote about itself, and delivers that', async () => {
    const converter = new FakeDocumentConverter();
    const structure = new FakePdfStructureTool();
    const { status, output } = await convert('word-to-pdf', docx(), fakeEngines({ converter, structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(converter.requested).toEqual([{ from: 'docx', to: 'pdf' }]);
    // FR-801: what is delivered is what the provenance step returned, and it was handed the
    // converter's output — not the upload, and not skipped.
    expect(structure.provenanceRemovedFrom).toHaveLength(1);
    expect(output?.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Buffer.compare(output ?? Buffer.alloc(0), Buffer.from(structure.provenanceRemovedFrom[0] ?? []))).toBe(0);
  });

  it('converts a presentation, one operation per family of formats', async () => {
    const converter = new FakeDocumentConverter();
    const { status } = await convert('powerpoint-to-pdf', presentation(['one']), fakeEngines({ converter }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(converter.requested).toEqual([{ from: 'odp', to: 'pdf' }]);
  });

  it('reads a text upload as CSV for a spreadsheet conversion, since content cannot tell the two apart', async () => {
    const converter = new FakeDocumentConverter();
    const { job, status } = await convert('excel-to-pdf', Buffer.from('city,population\nLahore,1\n'), fakeEngines({ converter }));
    expect(job.inputFormat).toBe('csv');
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(converter.requested).toEqual([{ from: 'csv', to: 'pdf' }]);
  });

  it('refuses a format the operation does not take, at upload, naming the formats it does', async () => {
    service = testService({ now: Date.now });
    expect(await submit(service.jobs, 'word-to-pdf', pdf())).toEqual({
      ok: false,
      error: createError('UnsupportedFormat', { detected: 'pdf', accepted: ['docx', 'doc', 'odt', 'rtf', 'txt'] }),
    });
    expect(await submit(service.jobs, 'powerpoint-to-pdf', docx())).toMatchObject({
      ok: false,
      error: { kind: 'UnsupportedFormat', detail: { detected: 'docx' } },
    });
  });

  it('records the converter’s failure as the job’s, and removes nothing from a document that was never made', async () => {
    const failure = createError('CorruptDocument', { stage: 'header' });
    const structure = new FakePdfStructureTool();
    const { status, output } = await convert(
      'word-to-pdf',
      docx(),
      fakeEngines({ converter: new FakeDocumentConverter({ failWith: failure }), structure }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(structure.provenanceRemovedFrom).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('fails the job rather than deliver a document whose provenance could not be removed', async () => {
    const failure = createError('EngineFailure', { capability: 'pdf-structure', exitCode: 2 });
    const { status, output } = await convert(
      'word-to-pdf',
      docx(),
      fakeEngines({ structure: new FakePdfStructureTool({ failWith: failure }) }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(output).toBeUndefined();
  });

  it('fails a conversion still running at the job’s deadline as a timeout, and cancels the engine (FR-223)', async () => {
    let cancelled = false;
    const hanging: DocumentConverter = Object.assign(new FakeDocumentConverter(), {
      convert: (_request: unknown, call: { readonly signal: AbortSignal }) =>
        new Promise<EngineOutcome<Uint8Array>>((resolve) => {
          call.signal.addEventListener('abort', () => {
            cancelled = true;
            resolve({ status: 'aborted' });
          });
        }),
    });
    const { status } = await convert('word-to-pdf', docx(), fakeEngines({ converter: hanging }), 200);
    expect(status).toEqual({
      ok: true,
      value: expect.objectContaining({ status: 'failed', error: createError('Timeout', { limitMs: 200 }) }),
    });
    expect(cancelled).toBe(true);
  });
});

describe('PDF to PowerPoint (FR-205)', () => {
  const PICTURE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const scan = (pageNumber: number) => ({ pageNumber, rotate: 0, image: PICTURE, format: 'jpg', dotsPerInch: 200 }) as const;
  const NOT_SCANNED = { pageCount: 3, pages: [], undecoded: [], unreadable: 0 } as const;
  const PROPERTIES = { title: 'Quarterly Review', author: 'Ayesha Khan', created: '2024-03-05T09:00:00Z' as W3cDate };

  /** Submit, claim and run one job, with the service's own upload cap; its end, output and format. */
  async function converted(bytes: Uint8Array, engines: Engines, maxUploadBytes = 1_000_000) {
    service = testService({ now: Date.now, maxUploadBytes });
    const submitted = await submit(service.jobs, 'pdf-to-powerpoint', bytes);
    if (!submitted.ok) return { refused: submitted.error, status: undefined, output: undefined, format: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, DEADLINE_MS);
    const status = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') return { refused: undefined, status, output: undefined, format: undefined };
    const output = await readFile(download.value.file);
    const { format } = download.value;
    await download.value.release();
    return { refused: undefined, status, output, format };
  }

  it('converts a clean PDF to a presentation, carrying the document’s own properties into it (FR-800)', async () => {
    const converter = new FakeDocumentConverter();
    const structure = new FakePdfStructureTool({ properties: PROPERTIES, scanned: NOT_SCANNED });
    const { status, output, format } = await converted(pdf(), fakeEngines({ converter, structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(converter.requested).toEqual([{ from: 'pdf', to: 'pptx' }]);
    expect(converter.propertiesGiven).toEqual([PROPERTIES]);
    // The converter's package is delivered as it came back: the adapter has already removed
    // its own stamp, and there is no PDF provenance step for an office file.
    expect(structure.provenanceRemovedFrom).toEqual([]);
    expect(output?.subarray(0, 2).toString()).toBe('PK');
    expect(format).toBe('pptx');
  });

  it('converts a PDF whose pages are partly scans, since the rest has text to edit', async () => {
    const converter = new FakeDocumentConverter();
    const structure = new FakePdfStructureTool({ scanned: { pageCount: 3, pages: [scan(2)], undecoded: [], unreadable: 0 } });
    const { status } = await converted(pdf(), fakeEngines({ converter, structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(converter.requested).toHaveLength(1);
  });

  it.each([
    ['every page a scan it can read', { pageCount: 2, pages: [scan(1), scan(2)], undecoded: [], unreadable: 0 }],
    ['every page a scan, some in a format it cannot read', { pageCount: 2, pages: [scan(1)], undecoded: [], unreadable: 1 }],
    ['every page a scan, some stored as fax', { pageCount: 2, pages: [scan(1)], undecoded: [{ pageNumber: 2, rotate: 0 as const, dotsPerInch: 200 }], unreadable: 0 }],
  ])('refuses a PDF with %s, rather than deliver slides of pictures (OI-04)', async (_, scanned) => {
    const converter = new FakeDocumentConverter();
    const { status, output } = await converted(pdf(), fakeEngines({ converter, structure: new FakePdfStructureTool({ scanned }) }));
    expect(status).toEqual({
      ok: true,
      value: expect.objectContaining({
        status: 'failed',
        error: createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'scanned-document' }),
      }),
    });
    expect(converter.requested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('refuses a password-protected PDF as needing its password, before converting anything', async () => {
    const converter = new FakeDocumentConverter();
    const encrypted = pdf('4 0 obj << /Filter /Standard /V 5 /R 6 >> endobj\n% /Encrypt 4 0 R');
    const { status, output } = await converted(encrypted, fakeEngines({ converter, structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: createError('PasswordRequired', {}) }) });
    expect(converter.requested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('fails a corrupt PDF as corrupt, with nothing converted and nothing delivered', async () => {
    const failure = createError('CorruptDocument', { stage: 'cross-reference-table' });
    const converter = new FakeDocumentConverter();
    const { status, output } = await converted(pdf(), fakeEngines({ converter, structure: new FakePdfStructureTool({ failWith: failure }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(converter.requested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('records the converter’s failure as the job’s', async () => {
    const failure = createError('EngineFailure', { capability: 'office-conversion', exitCode: null });
    const { status, output } = await converted(
      pdf(),
      fakeEngines({ converter: new FakeDocumentConverter({ failWith: failure }), structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(output).toBeUndefined();
  });

  it('converts a PDF exactly at the upload cap, and refuses one a byte over it (FR-221)', async () => {
    const cap = 200_000;
    const atCap = pdfDocument([{ text: ['at the cap'] }], { exactBytes: cap });
    expect(atCap.length).toBe(cap);
    const engines = () => fakeEngines({ structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) });
    expect((await converted(atCap, engines(), cap)).status).toMatchObject({ ok: true, value: { status: 'completed' } });
    const over = pdfDocument([{ text: ['over the cap'] }], { exactBytes: cap + 1 });
    expect((await converted(over, engines(), cap)).refused).toEqual(createError('FileTooLarge', { limitBytes: cap, actualBytes: cap + 1 }));
  });

  it('refuses anything but a PDF at upload', async () => {
    service = testService({ now: Date.now });
    expect(await submit(service.jobs, 'pdf-to-powerpoint', docx())).toMatchObject({
      ok: false,
      error: { kind: 'UnsupportedFormat', detail: { detected: 'docx', accepted: ['pdf'] } },
    });
  });
});

describe('PDF to Word (FR-201)', () => {
  const PICTURE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const scan = (pageNumber: number) => ({ pageNumber, rotate: 0, image: PICTURE, format: 'jpg', dotsPerInch: 200 }) as const;
  const NOT_SCANNED = { pageCount: 3, pages: [], undecoded: [], unreadable: 0 } as const;
  const PROPERTIES = { title: 'Quarterly Review', author: 'Ayesha Khan', created: '2024-03-05T09:00:00Z' as W3cDate };
  const text = (bytes: Uint8Array | undefined): string => (bytes === undefined ? '' : new TextDecoder().decode(bytes));

  /** Submit, claim and run one job, with the service's own upload cap; its end, output and format. */
  async function converted(bytes: Uint8Array, engines: Engines, maxUploadBytes = 1_000_000) {
    service = testService({ now: Date.now, maxUploadBytes });
    const submitted = await submit(service.jobs, 'pdf-to-word', bytes);
    if (!submitted.ok) return { refused: submitted.error, status: undefined, output: undefined, format: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, DEADLINE_MS);
    const status = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') return { refused: undefined, status, output: undefined, format: undefined };
    const output = await readFile(download.value.file);
    const { format } = download.value;
    await download.value.release();
    return { refused: undefined, status, output, format };
  }

  it('reflows a clean PDF, imports the reflow as a Word document with the PDF\u2019s own properties, and delivers that (FR-800)', async () => {
    const layout = new FakeLayoutReader();
    const converter = new FakeDocumentConverter();
    const structure = new FakePdfStructureTool({ properties: PROPERTIES, scanned: NOT_SCANNED });
    const { status, output, format } = await converted(pdf(), fakeEngines({ layout, converter, structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(layout.requests).toHaveLength(1);
    // The converter is handed the reflow, never the PDF: LibreOffice's own PDF import makes a
    // page of positioned text boxes, which is the output OI-04 rejected.
    expect(converter.requested).toEqual([{ from: 'html', to: 'docx' }]);
    expect(text(converter.documentsGiven[0])).toBe(FAKE_REFLOW);
    expect(converter.propertiesGiven).toEqual([PROPERTIES]);
    expect(structure.provenanceRemovedFrom).toEqual([]);
    expect(output?.subarray(0, 2).toString()).toBe('PK');
    expect(format).toBe('docx');
  });

  it('carries the tables and pictures the layout engine read through to the converter as they came', async () => {
    const html = '<!DOCTYPE html><html><body><table><tr><td>North</td><td>1,204</td></tr></table><figure><img src="data:image/png;base64,AA=="></figure></body></html>';
    const converter = new FakeDocumentConverter();
    const { status } = await converted(pdf(), fakeEngines({ layout: new FakeLayoutReader({ html }), converter, structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(text(converter.documentsGiven[0])).toBe(html);
  });

  it('converts a PDF whose pages are partly scans, since the rest has text to edit', async () => {
    const converter = new FakeDocumentConverter();
    const structure = new FakePdfStructureTool({ scanned: { pageCount: 3, pages: [scan(2)], undecoded: [], unreadable: 0 } });
    const { status } = await converted(pdf(), fakeEngines({ converter, structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(converter.requested).toHaveLength(1);
  });

  it('refuses a PDF whose every page is a scan, before the layout engine reads it, rather than deliver a document of pictures', async () => {
    const layout = new FakeLayoutReader();
    const converter = new FakeDocumentConverter();
    const scanned = { pageCount: 2, pages: [scan(1), scan(2)], undecoded: [], unreadable: 0 };
    const { status, output } = await converted(pdf(), fakeEngines({ layout, converter, structure: new FakePdfStructureTool({ scanned }) }));
    expect(status).toEqual({
      ok: true,
      value: expect.objectContaining({ status: 'failed', error: createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'scanned-document' }) }),
    });
    expect(layout.requests).toEqual([]);
    expect(converter.requested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('refuses a password-protected PDF as needing its password, before reading or converting anything', async () => {
    const layout = new FakeLayoutReader();
    const converter = new FakeDocumentConverter();
    const encrypted = pdf('4 0 obj << /Filter /Standard /V 5 /R 6 >> endobj\n% /Encrypt 4 0 R');
    const { status, output } = await converted(encrypted, fakeEngines({ layout, converter, structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: createError('PasswordRequired', {}) }) });
    expect(layout.requests).toEqual([]);
    expect(converter.requested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('fails a corrupt PDF as corrupt, with nothing read, converted or delivered', async () => {
    const failure = createError('CorruptDocument', { stage: 'cross-reference-table' });
    const layout = new FakeLayoutReader();
    const converter = new FakeDocumentConverter();
    const { status, output } = await converted(pdf(), fakeEngines({ layout, converter, structure: new FakePdfStructureTool({ failWith: failure }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(layout.requests).toEqual([]);
    expect(converter.requested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it.each([
    ['a document past its page limit', createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' })],
    ['running out of memory', createError('OutOfMemory', { stage: 'process' })],
    ['an unexplained exit', createError('EngineFailure', { capability: 'layout-analysis', exitCode: 1 })],
  ])('records the layout engine refusing %s as the job\'s failure, and converts nothing', async (_, failure) => {
    const converter = new FakeDocumentConverter();
    const { status, output } = await converted(
      pdf(),
      fakeEngines({ layout: new FakeLayoutReader({ failWith: failure }), converter, structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(converter.requested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('records the converter\u2019s failure as the job\u2019s', async () => {
    const failure = createError('EngineFailure', { capability: 'office-conversion', exitCode: null });
    const { status, output } = await converted(
      pdf(),
      fakeEngines({ converter: new FakeDocumentConverter({ failWith: failure }), structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(output).toBeUndefined();
  });

  it('converts a PDF exactly at the upload cap, and refuses one a byte over it (FR-221)', async () => {
    const cap = 200_000;
    const atCap = pdfDocument([{ text: ['at the cap'] }], { exactBytes: cap });
    expect(atCap.length).toBe(cap);
    const engines = () => fakeEngines({ structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) });
    expect((await converted(atCap, engines(), cap)).status).toMatchObject({ ok: true, value: { status: 'completed' } });
    const over = pdfDocument([{ text: ['over the cap'] }], { exactBytes: cap + 1 });
    expect((await converted(over, engines(), cap)).refused).toEqual(createError('FileTooLarge', { limitBytes: cap, actualBytes: cap + 1 }));
  });

  it('refuses anything but a PDF at upload', async () => {
    service = testService({ now: Date.now });
    expect(await submit(service.jobs, 'pdf-to-word', docx())).toMatchObject({
      ok: false,
      error: { kind: 'UnsupportedFormat', detail: { detected: 'docx', accepted: ['pdf'] } },
    });
  });
});

describe('PDF to Excel (FR-203)', () => {
  const PICTURE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const scan = (pageNumber: number) => ({ pageNumber, rotate: 0, image: PICTURE, format: 'jpg', dotsPerInch: 200 }) as const;
  const NOT_SCANNED = { pageCount: 3, pages: [], undecoded: [], unreadable: 0 } as const;
  const PROPERTIES = { title: 'Weekly balances', author: 'Statistics unit', created: '2026-12-30T16:30:00Z' as W3cDate };
  const onPage = (pageNumber: number, text: string) => ({ ...FAKE_TABLE, pageNumber, cells: [{ row: 0, column: 0, rowSpan: 1, columnSpan: 1, text, header: false }] });

  /** Submit, claim and run one job, with the service's own upload cap; its end, output and format. */
  async function converted(bytes: Uint8Array, engines: Engines, maxUploadBytes = 1_000_000) {
    service = testService({ now: Date.now, maxUploadBytes });
    const submitted = await submit(service.jobs, 'pdf-to-excel', bytes);
    if (!submitted.ok) return { refused: submitted.error, status: undefined, output: undefined, format: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, DEADLINE_MS);
    const status = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') return { refused: undefined, status, output: undefined, format: undefined };
    const output = await readFile(download.value.file);
    const { format } = download.value;
    await download.value.release();
    return { refused: undefined, status, output, format };
  }
  const part = (book: Uint8Array | undefined, name: string): string =>
    book === undefined ? '' : (packageParts(book).get(name)?.content.toString('utf8') ?? '');

  it('converts a clean PDF with a table into a workbook, its figures as numbers and its properties the PDF\'s (FR-800)', async () => {
    const layout = new FakeLayoutReader();
    const structure = new FakePdfStructureTool({ properties: PROPERTIES, scanned: NOT_SCANNED });
    const { status, output, format } = await converted(pdf(), fakeEngines({ layout, structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(layout.requests).toHaveLength(1);
    expect(format).toBe('xlsx');
    expect(part(output, 'xl/workbook.xml')).toContain('<sheet name="Page 1 table 1"');
    expect(part(output, 'xl/worksheets/sheet1.xml')).toMatch(/<c r="B2" s="\d+"><v>1234<\/v><\/c>/);
    expect(part(output, 'docProps/core.xml')).toContain('<dc:title>Weekly balances</dc:title>');
    // No extended-properties part: nowhere for a writer to name itself (FR-801).
    expect(output === undefined ? [] : [...packageParts(output).keys()]).not.toContain('docProps/app.xml');
  });

  it('gives each table a sheet named for its page, numbering tables that share one', async () => {
    const layout = new FakeLayoutReader({ tables: [onPage(1, 'a'), onPage(1, 'b'), onPage(3, 'c')] });
    const { status, output } = await converted(pdf(), fakeEngines({ layout, structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    const names = [...part(output, 'xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]);
    expect(names).toEqual(['Page 1 table 1', 'Page 1 table 2', 'Page 3 table 1']);
  });

  it.each([
    ['finds no table', []],
    ['finds only tables with nothing in them', [{ ...FAKE_TABLE, cells: [] }]],
  ])('refuses a PDF in which it %s, rather than deliver an empty workbook', async (_, tables) => {
    const layout = new FakeLayoutReader({ tables });
    const { status, output } = await converted(pdf(), fakeEngines({ layout, structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }));
    expect(status).toEqual({
      ok: true,
      value: expect.objectContaining({ status: 'failed', error: createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'no-tables' }) }),
    });
    expect(output).toBeUndefined();
  });

  it('refuses a PDF whose every page is a scan, before the layout engine reads it', async () => {
    const layout = new FakeLayoutReader();
    const scanned = { pageCount: 2, pages: [scan(1)], undecoded: [{ pageNumber: 2, rotate: 0 as const, dotsPerInch: 200 }], unreadable: 0 };
    const { status, output } = await converted(pdf(), fakeEngines({ layout, structure: new FakePdfStructureTool({ scanned }) }));
    expect(status).toEqual({
      ok: true,
      value: expect.objectContaining({ status: 'failed', error: createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'scanned-document' }) }),
    });
    expect(layout.requests).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('refuses a password-protected PDF as needing its password, before reading any table', async () => {
    const layout = new FakeLayoutReader();
    const encrypted = pdf('4 0 obj << /Filter /Standard /V 5 /R 6 >> endobj\n% /Encrypt 4 0 R');
    const { status, output } = await converted(encrypted, fakeEngines({ layout, structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: createError('PasswordRequired', {}) }) });
    expect(layout.requests).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('fails a corrupt PDF as corrupt, with nothing read and nothing delivered', async () => {
    const failure = createError('CorruptDocument', { stage: 'cross-reference-table' });
    const layout = new FakeLayoutReader();
    const { status, output } = await converted(pdf(), fakeEngines({ layout, structure: new FakePdfStructureTool({ failWith: failure }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(layout.requests).toEqual([]);
    expect(output).toBeUndefined();
  });

  it.each([
    ['a document past its page limit', createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' })],
    ['running out of memory', createError('OutOfMemory', { stage: 'process' })],
    ['an unexplained exit', createError('EngineFailure', { capability: 'layout-analysis', exitCode: 1 })],
  ])('records the layout engine refusing %s as the job\'s failure', async (_, failure) => {
    const { status, output } = await converted(
      pdf(),
      fakeEngines({ layout: new FakeLayoutReader({ failWith: failure }), structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(output).toBeUndefined();
  });

  it('converts a PDF exactly at the upload cap, and refuses one a byte over it (FR-221)', async () => {
    const cap = 200_000;
    const atCap = pdfDocument([{ text: ['at the cap'] }], { exactBytes: cap });
    expect(atCap.length).toBe(cap);
    const engines = () => fakeEngines({ structure: new FakePdfStructureTool({ scanned: NOT_SCANNED }) });
    expect((await converted(atCap, engines(), cap)).status).toMatchObject({ ok: true, value: { status: 'completed' } });
    const over = pdfDocument([{ text: ['over the cap'] }], { exactBytes: cap + 1 });
    expect((await converted(over, engines(), cap)).refused).toEqual(createError('FileTooLarge', { limitBytes: cap, actualBytes: cap + 1 }));
  });

  it('refuses anything but a PDF at upload', async () => {
    service = testService({ now: Date.now });
    expect(await submit(service.jobs, 'pdf-to-excel', docx())).toMatchObject({
      ok: false,
      error: { kind: 'UnsupportedFormat', detail: { detected: 'docx', accepted: ['pdf'] } },
    });
  });
});

describe('Repair PDF (FR-210)', () => {
  /** Submit, claim and run one job, with the service's own upload cap; its end, output and format. */
  async function repaired(bytes: Uint8Array, engines: Engines, maxUploadBytes = 1_000_000) {
    service = testService({ now: Date.now, maxUploadBytes });
    const submitted = await submit(service.jobs, 'repair-pdf', bytes);
    if (!submitted.ok) return { refused: submitted.error, status: undefined, output: undefined, format: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, DEADLINE_MS);
    const status = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') return { refused: undefined, status, output: undefined, format: undefined };
    const output = await readFile(download.value.file);
    const { format } = download.value;
    await download.value.release();
    return { refused: undefined, status, output, format };
  }

  it('hands the document to the structure engine and delivers what it rebuilt, with no provenance step (FR-800)', async () => {
    const structure = new FakePdfStructureTool();
    const input = pdf();
    const { status, output, format } = await repaired(input, fakeEngines({ structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(structure.repaired).toHaveLength(1);
    expect(structure.provenanceRemovedFrom).toEqual([]);
    expect(format).toBe('pdf');
    expect(output?.equals(Buffer.from(input))).toBe(true);
  });

  it('accepts a damaged PDF at upload, since inspection needs only its header', async () => {
    const damaged = Buffer.concat([Buffer.from(pdf()).subarray(0, 120), Buffer.from('\u0000cut short', 'latin1')]);
    const { refused, status } = await repaired(damaged, fakeEngines({ structure: new FakePdfStructureTool() }));
    expect(refused).toBeUndefined();
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
  });

  it('refuses a password-protected PDF as needing its password', async () => {
    const encrypted = pdf('4 0 obj << /Filter /Standard /V 5 /R 6 >> endobj\n% /Encrypt 4 0 R');
    const { status, output } = await repaired(encrypted, fakeEngines({ structure: new FakePdfStructureTool() }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: createError('PasswordRequired', {}) }) });
    expect(output).toBeUndefined();
  });

  it('fails a file with nothing to rebuild as corrupt, and delivers nothing', async () => {
    const failure = createError('CorruptDocument', { stage: 'cross-reference-table' });
    const { status, output } = await repaired(pdf(), fakeEngines({ structure: new FakePdfStructureTool({ failWith: failure }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(output).toBeUndefined();
  });

  it('records the structure engine\u2019s failure as the job\u2019s', async () => {
    const failure = createError('EngineFailure', { capability: 'pdf-structure', exitCode: 1 });
    const { status, output } = await repaired(pdf(), fakeEngines({ structure: new FakePdfStructureTool({ failWith: failure }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(output).toBeUndefined();
  });

  it('repairs a PDF exactly at the upload cap, and refuses one a byte over it (FR-221)', async () => {
    const cap = 200_000;
    const atCap = pdfDocument([{ text: ['at the cap'] }], { exactBytes: cap });
    expect(atCap.length).toBe(cap);
    expect((await repaired(atCap, fakeEngines({ structure: new FakePdfStructureTool() }), cap)).status).toMatchObject({ ok: true, value: { status: 'completed' } });
    const over = pdfDocument([{ text: ['over the cap'] }], { exactBytes: cap + 1 });
    expect((await repaired(over, fakeEngines({ structure: new FakePdfStructureTool() }), cap)).refused).toEqual(
      createError('FileTooLarge', { limitBytes: cap, actualBytes: cap + 1 }),
    );
  });

  it('refuses anything but a PDF at upload', async () => {
    service = testService({ now: Date.now });
    expect(await submit(service.jobs, 'repair-pdf', docx())).toMatchObject({
      ok: false,
      error: { kind: 'UnsupportedFormat', detail: { detected: 'docx', accepted: ['pdf'] } },
    });
  });
});

describe('OCR PDF (FR-208)', () => {
  const PICTURE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const scan = (pageNumber: number, rotate: 0 | 90 | 180 | 270 = 0) =>
    ({ pageNumber, rotate, image: PICTURE, format: 'jpg', dotsPerInch: 200 }) as const;

  it('recognises the scanned pages in the configured languages, lays the text over those pages, and delivers that', async () => {
    const structure = new FakePdfStructureTool({ scanned: { pageCount: 3, pages: [scan(1), scan(3, 90)], undecoded: [], unreadable: 0 } });
    const ocr = new FakeOcrEngine();
    const { status, output } = await convert('ocr-pdf', pdf(), fakeEngines({ structure, ocr, ocrLanguages: ['english', 'urdu'] }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(ocr.layersRequested).toEqual([
      {
        pages: [
          { image: PICTURE, format: 'jpg', dotsPerInch: 200 },
          { image: PICTURE, format: 'jpg', dotsPerInch: 200 },
        ],
        languages: ['english', 'urdu'],
      },
    ]);
    // The layer covers exactly the scanned pages, each told its rotation so the text lands
    // where the picture is; page 2 had text already and is left alone.
    expect(structure.overlays.map((overlay) => overlay.pages)).toEqual([
      [{ pageNumber: 1, rotate: 0 }, { pageNumber: 3, rotate: 90 }],
    ]);
    // The overlay was handed the upload and the recogniser's layer, and what it returned is
    // what is delivered.
    const overlay = structure.overlays[0];
    expect(Buffer.from(overlay?.document ?? [])).toEqual(pdf());
    expect(output).toEqual(Buffer.concat([pdf(), Buffer.from(overlay?.layer ?? [])]));
  });

  it('shows how many scanned pages are recognised in the job\u2019s status while it runs, page by page', async () => {
    const structure = new FakePdfStructureTool({ scanned: { pageCount: 3, pages: [scan(1), scan(2), scan(3)], undecoded: [], unreadable: 0 } });
    const fake = new FakeOcrEngine();
    const seen: unknown[] = [];
    let jobId = '';
    // The fake recogniser, with a look at the job's status after each page it reports.
    const ocr: typeof fake = Object.create(fake) as typeof fake;
    ocr.textLayer = (request, call) =>
      fake.textLayer(request, {
        ...call,
        onProgress: (progress) => {
          call.onProgress?.(progress);
          const status = service?.jobs.status(jobId);
          seen.push(status?.ok === true ? status.value.progress : undefined);
        },
      });
    service = testService({ now: Date.now });
    const submitted = await submit(service.jobs, 'ocr-pdf', pdf());
    if (!submitted.ok) throw new Error('refused');
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    jobId = job.id;
    await runJob(service.jobs, fakeEngines({ structure, ocr }), 'worker-a', job, DEADLINE_MS);
    expect(seen).toEqual([1, 2, 3].map((done) => ({ unit: 'page', done, total: 3 })));
    expect(service.jobs.status(job.id)).toMatchObject({ ok: true, value: { status: 'completed' } });
  });

  it('keeps the document’s own metadata: nothing new was made, so there is no provenance to remove', async () => {
    const structure = new FakePdfStructureTool();
    const { status } = await convert('ocr-pdf', pdf(), fakeEngines({ structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(structure.provenanceRemovedFrom).toEqual([]);
  });

  it('refuses a document with no scanned pages rather than return an unchanged copy', async () => {
    const ocr = new FakeOcrEngine();
    const { status, output } = await convert(
      'ocr-pdf',
      pdf(),
      fakeEngines({ structure: new FakePdfStructureTool({ scanned: { pageCount: 2, pages: [], undecoded: [], unreadable: 0 } }), ocr }),
    );
    expect(status).toEqual({
      ok: true,
      value: expect.objectContaining({
        status: 'failed',
        error: createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'no-scanned-pages' }),
      }),
    });
    expect(ocr.layersRequested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('has the rasteriser draw the scans the structure engine does not decode, and recognises them with the rest, in page order', async () => {
    const structure = new FakePdfStructureTool({
      scanned: { pageCount: 4, pages: [scan(2)], undecoded: [{ pageNumber: 4, rotate: 270, dotsPerInch: 300 }, { pageNumber: 1, rotate: 0, dotsPerInch: 204 }], unreadable: 0 },
    });
    const ocr = new FakeOcrEngine();
    const rasterizer = new FakePageRasterizer();
    const { status } = await convert('ocr-pdf', pdf(), fakeEngines({ structure, ocr, rasterizer }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    // Drawn at the resolution each was scanned at, from the upload itself.
    expect(rasterizer.requests.map(({ document, pages }) => [Buffer.from(document).equals(pdf()), pages])).toEqual([
      [true, [{ pageNumber: 4, dotsPerInch: 300 }, { pageNumber: 1, dotsPerInch: 204 }]],
    ]);
    expect(ocr.layersRequested[0]?.pages.map(({ format, dotsPerInch }) => [format, dotsPerInch])).toEqual([
      ['png', 204],
      ['jpg', 200],
      ['png', 300],
    ]);
    // Each drawn page keeps its rotation, so its text lands on its picture.
    expect(structure.overlays.map((overlay) => overlay.pages)).toEqual([
      [{ pageNumber: 1, rotate: 0 }, { pageNumber: 2, rotate: 0 }, { pageNumber: 4, rotate: 270 }],
    ]);
  });

  it('records the rasteriser’s refusal as the job’s, and recognises nothing', async () => {
    const structure = new FakePdfStructureTool({
      scanned: { pageCount: 1, pages: [], undecoded: [{ pageNumber: 1, rotate: 0, dotsPerInch: 300 }], unreadable: 0 },
    });
    const refusal = createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'expands-beyond-limit' });
    const ocr = new FakeOcrEngine();
    const { status, output } = await convert('ocr-pdf', pdf(), fakeEngines({ structure, ocr, rasterizer: new FakePageRasterizer({ failWith: refusal }) }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: refusal }) });
    expect(ocr.layersRequested).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('draws nothing when every scan is one the structure engine decodes', async () => {
    const rasterizer = new FakePageRasterizer();
    await convert('ocr-pdf', pdf(), fakeEngines({ rasterizer }));
    expect(rasterizer.requests).toEqual([]);
  });

  it('says the scans could not be read when every scanned page’s picture is damaged', async () => {
    const { status } = await convert(
      'ocr-pdf',
      pdf(),
      fakeEngines({ structure: new FakePdfStructureTool({ scanned: { pageCount: 2, pages: [], undecoded: [], unreadable: 2 } }) }),
    );
    expect(status).toMatchObject({
      ok: true,
      value: { status: 'failed', error: { kind: 'UnsupportedFormat', detail: { feature: 'unreadable-scan' } } },
    });
  });

  it('records the recogniser’s failure as the job’s, and overlays nothing', async () => {
    const failure = createError('EngineFailure', { capability: 'ocr', exitCode: 1 });
    const structure = new FakePdfStructureTool();
    const { status, output } = await convert(
      'ocr-pdf',
      pdf(),
      fakeEngines({ structure, ocr: new FakeOcrEngine({ failWith: failure }) }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(structure.overlays).toEqual([]);
    expect(output).toBeUndefined();
  });

  it('records a failure to read the document’s structure as the job’s', async () => {
    const failure = createError('CorruptDocument', { stage: 'cross-reference-table' });
    const ocr = new FakeOcrEngine();
    const { status } = await convert('ocr-pdf', pdf(), fakeEngines({ structure: new FakePdfStructureTool({ failWith: failure }), ocr }));
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(ocr.layersRequested).toEqual([]);
  });

  it('refuses anything but a PDF at upload', async () => {
    service = testService({ now: Date.now });
    expect(await submit(service.jobs, 'ocr-pdf', docx())).toEqual({
      ok: false,
      error: createError('UnsupportedFormat', { detected: 'docx', accepted: ['pdf'] }),
    });
  });

  it('fails recognition still running at the job’s deadline as a timeout, and cancels the engine (FR-223)', async () => {
    let cancelled = false;
    const hanging = Object.assign(new FakeOcrEngine(), {
      textLayer: (_request: unknown, call: { readonly signal: AbortSignal }) =>
        new Promise<EngineOutcome<Uint8Array>>((resolve) => {
          call.signal.addEventListener('abort', () => {
            cancelled = true;
            resolve({ status: 'aborted' });
          });
        }),
    });
    const { status } = await convert('ocr-pdf', pdf(), fakeEngines({ ocr: hanging }), 200);
    expect(status).toEqual({
      ok: true,
      value: expect.objectContaining({ status: 'failed', error: createError('Timeout', { limitMs: 200 }) }),
    });
    expect(cancelled).toBe(true);
  });
});

describe('HTML to PDF (FR-207)', () => {
  const ALLOWED = ['public.example', '127.0.0.1', '10.0.0.1', '192.168.1.1', '169.254.169.254']; // config-exempt: SEC-06 test, an allowlist naming private addresses the service must still refuse

  /** Submit an address, claim and run its job; its refusal, or its end and output. */
  async function rendered(address: string, engines: Engines, allowed: readonly string[] = ALLOWED) {
    service = testService({ now: Date.now, renderAllowedHosts: allowed });
    const submitted = await service.jobs.submit({ operation: 'html-to-pdf', client: CLIENT, address });
    if (!submitted.ok) return { refused: submitted.error, status: undefined, output: undefined, job: undefined };
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, engines, 'worker-a', job, DEADLINE_MS);
    const status = service.jobs.status(job.id);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    let output: Buffer | undefined;
    if (download.ok && download.value.kind === 'ready') {
      output = await readFile(download.value.file);
      await download.value.release();
    }
    return { refused: undefined, status, output, job };
  }

  const refusedAddress = createError('InvalidInput', { expectation: 'web-address' });

  it('renders pasted markup, then removes what the browser wrote about itself, and delivers that (FR-801)', async () => {
    const renderer = new FakeHtmlRenderer();
    const structure = new FakePdfStructureTool();
    const markup = Buffer.from('<!doctype html><h1>quarterly figures</h1>');
    const { status, output } = await convert('html-to-pdf', markup, fakeEngines({ renderer, structure }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(renderer.requests.map((request) => request.source)).toEqual([{ kind: 'markup', html: markup.toString() }]);
    expect(structure.provenanceRemovedFrom).toHaveLength(1);
    expect(output?.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('reads a fragment of markup with no doctype as markup, since content cannot tell it from text', async () => {
    const renderer = new FakeHtmlRenderer();
    const { status } = await convert('html-to-pdf', Buffer.from('<p>just a fragment</p>'), fakeEngines({ renderer }));
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(renderer.requests[0]?.source).toEqual({ kind: 'markup', html: '<p>just a fragment</p>' });
  });

  it('renders an allowlisted address, handing the renderer the address and not a file', async () => {
    const renderer = new FakeHtmlRenderer({ allowedHosts: ['public.example'] });
    const { status } = await rendered('https://public.example/report', fakeEngines({ renderer })); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(status).toMatchObject({ ok: true, value: { status: 'completed' } });
    expect(renderer.requests.map((request) => request.source)).toEqual([{ kind: 'address', url: 'https://public.example/report' }]); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  });

  it.each([
    ['127.0.0.1', 'http://127.0.0.1/'], // config-exempt: SEC-06 test, a loopback address the service must refuse
    ['10.0.0.1', 'http://10.0.0.1/'], // config-exempt: SEC-06 test, a private address the service must refuse
    ['192.168.1.1', 'http://192.168.1.1/'], // config-exempt: SEC-06 test, a private address the service must refuse
    ['169.254.169.254', 'http://169.254.169.254/latest/meta-data/'], // config-exempt: SEC-06 test, the metadata address the service must refuse
  ])('refuses %s at submission, allowlisted or not, and queues nothing (SEC-06)', async (_case, address) => {
    const renderer = new FakeHtmlRenderer({ allowedHosts: ALLOWED });
    const { refused } = await rendered(address, fakeEngines({ renderer }));
    expect(refused).toEqual(refusedAddress);
    expect(service?.jobs.claim('worker-a')).toBeUndefined();
    expect(renderer.requests).toEqual([]);
  });

  it.each([
    ['a host nobody allowlisted', 'https://elsewhere.example/', ALLOWED], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ['any host at all, when the allowlist is empty', 'https://public.example/', []], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    ['a local file', 'file:///etc/passwd', ALLOWED],
    ['an address with credentials in it', 'https://user:secret@public.example/', ALLOWED], // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
  ])('refuses %s at submission', async (_case, address, allowed) => {
    expect((await rendered(address, fakeEngines(), allowed)).refused).toEqual(refusedAddress);
  });

  it('records the renderer\u2019s refusal of an address as the job\u2019s — a name that resolves privately, or a redirect', async () => {
    // What only rendering can show: that the page's name resolves to a private address, or
    // that it redirects to one. The real renderer finds both; `conversions.container.test.ts`
    // and `chromium.test.ts` show it, against a real browser. Here, that its answer reaches
    // the job as the user's to correct, with nothing delivered.
    const renderer = new FakeHtmlRenderer({ allowedHosts: ['public.example'], failWith: refusedAddress });
    const { status, output } = await rendered('https://public.example/redirects-inside', fakeEngines({ renderer })); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: refusedAddress }) });
    expect(output).toBeUndefined();
  });

  it('refuses an address for an operation that takes a file', async () => {
    service = testService({ now: Date.now, renderAllowedHosts: ALLOWED });
    expect(await service.jobs.submit({ operation: 'word-to-pdf', client: CLIENT, address: 'https://public.example/' })).toEqual({ // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
      ok: false,
      error: createError('InvalidInput', { expectation: 'file-selection' }),
    });
  });

  it('keeps the address in the job\u2019s own directory, never in the job store, and deletes it with the job (INV-6)', async () => {
    const address = 'https://public.example/private-report-7731'; // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    service = testService({ now: Date.now, renderAllowedHosts: ['public.example'] });
    const submitted = await service.jobs.submit({ operation: 'html-to-pdf', client: CLIENT, address });
    if (!submitted.ok) throw new Error('refused');
    const scratch = path.join(service.settings.workDir, 'jobs', submitted.value.job.id);
    expect(readFileSync(path.join(scratch, 'address.txt'), 'utf8')).toBe(address);
    const store = path.dirname(service.storeFile);
    for (const file of readdirSync(store)) {
      expect(readFileSync(path.join(store, file)).includes(Buffer.from('private-report-7731'))).toBe(false);
    }
    const job = service.jobs.claim('worker-a');
    if (job === undefined) throw new Error('nothing to claim');
    await runJob(service.jobs, fakeEngines({ renderer: new FakeHtmlRenderer({ allowedHosts: ['public.example'] }) }), 'worker-a', job, DEADLINE_MS);
    const download = await service.jobs.openDownload(submitted.value.downloadToken);
    if (!download.ok || download.value.kind !== 'ready') throw new Error('no download');
    await download.value.release();
    expect(existsSync(scratch)).toBe(false);
  });

  it('fails the job rather than deliver a PDF whose provenance could not be removed', async () => {
    const failure = createError('CorruptDocument', { stage: 'cross-reference-table' });
    const { status, output } = await convert(
      'html-to-pdf',
      Buffer.from('<!doctype html><p>x</p>'),
      fakeEngines({ structure: new FakePdfStructureTool({ failWith: failure }) }),
    );
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
    expect(output).toBeUndefined();
  });

  it('records the renderer\u2019s failure as the job\u2019s', async () => {
    const failure = createError('NetworkFailure', { phase: 'request' });
    const { status } = await rendered('https://public.example/', fakeEngines({ renderer: new FakeHtmlRenderer({ allowedHosts: ['public.example'], failWith: failure }) })); // config-exempt: SEC-06 test, an address the guard is asserted to judge; nothing connects to it
    expect(status).toEqual({ ok: true, value: expect.objectContaining({ status: 'failed', error: failure }) });
  });

  it('refuses anything but markup at upload', async () => {
    service = testService({ now: Date.now });
    expect(await submit(service.jobs, 'html-to-pdf', pdf())).toMatchObject({
      ok: false,
      error: { kind: 'UnsupportedFormat', detail: { detected: 'pdf', accepted: ['html'] } },
    });
  });
});
