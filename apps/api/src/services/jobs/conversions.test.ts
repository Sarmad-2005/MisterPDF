/**
 * The conversions of the FR-200 series through the job pipeline, with fake engines: what a
 * conversion accepts, what it asks the engines for, and how each way it can end is
 * recorded. On any machine. The same pipeline against the real engines, each in a
 * container, is `conversions.container.test.ts`.
 */

import { readFile } from 'node:fs/promises';

import { afterEach, describe, expect, it } from 'vitest';

import { createError } from '@misterpdf/core';
import type { DocumentConverter, EngineOutcome } from '@misterpdf/engines';
import { FakeDocumentConverter, FakePdfStructureTool } from '@misterpdf/engines/fakes';

import { docx, pdf, presentation } from '../../testing/documents.js';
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
