/**
 * The PDFium rasteriser, in the engines image — FR-208, FR-227.
 *
 * What it is for is reading the scans qpdf does not decode, so that is what is drawn: a
 * black-and-white page stored as CCITT Group 4 fax, as JBIG2, and with inverted samples and a
 * decode array that turns them back. Each drawing is compared, pixel by pixel, with the picture
 * that was encoded, which is also the proof that the suites' own fax and JBIG2 encoders
 * (`testing/fax.ts`) are right.
 *
 * Container-only: the program is the engines image's own. CI fails this suite if it skips
 * (`scripts/check-required-suites.mjs`).
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { EngineOutcome } from '../capabilities/engine.js';
import { FAX_CODE_TABLES } from '../testing/fax.js';
import { engineHosts } from '../testing/hosts.js';
import { decodePng, scanPdf, type Pixels } from '../testing/scans.js';
import { QpdfStructureTool } from '../qpdf/qpdf.js';
import { ALL_PERMISSIONS } from '../capabilities/pdf-structure-tool.js';
import { PdfiumRasterizer } from './pdfium.js';

const TIMEOUT_MS = 120_000; // config-exempt: bound on a container test
const MAX_PAGE_BYTES = 50_000_000; // config-exempt: the byte limit under test, well below a real deployment's

const rasterHost = (await engineHosts('rasterize')).find((host) => host.name === 'container');
const structureHost = (await engineHosts('pdf-structure')).find((host) => host.name === 'container');

const call = () => ({ signal: new AbortController().signal });

function valueOf<T>(outcome: EngineOutcome<T>): T {
  if (outcome.status !== 'completed') throw new Error(`expected completed, got ${JSON.stringify(outcome)}`);
  return outcome.value;
}

/** A 1-bit picture, 0 as black: blocks, lines and noise, with runs of every length a scan has. */
function pattern(width: number, height: number): Pixels {
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const rowBytes = Math.ceil(width / 8);
  const data = new Uint8Array(rowBytes * height).fill(0xff);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const black = ((x >> 5) + (y >> 4)) % 4 === 0 || y % 97 === 3 || (y > height / 2 && random() < 0.15);
      if (black) data[y * rowBytes + (x >> 3)] = (data[y * rowBytes + (x >> 3)] ?? 0) & ~(0x80 >> (x & 7));
    }
  }
  return { width, height, channels: 1, bitsPerComponent: 1, data };
}

/** The share of pixels where a drawn grey page and a 1-bit picture disagree about black. */
function disagreement(drawn: Uint8Array, picture: Pixels): number {
  const grey = decodePng(drawn);
  if (grey.width !== picture.width || grey.height !== picture.height) return 1;
  const rowBytes = Math.ceil(picture.width / 8);
  let differing = 0;
  for (let y = 0; y < picture.height; y += 1) {
    for (let x = 0; x < picture.width; x += 1) {
      const blackThere = (((picture.data[y * rowBytes + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1) === 0;
      const blackHere = (grey.data[y * grey.width + x] ?? 255) < 128;
      if (blackThere !== blackHere) differing += 1;
    }
  }
  return differing / (picture.width * picture.height);
}

describe('the suites\u2019 fax code tables', () => {
  it('are each prefix-free, as a code a decoder reads bit by bit must be', () => {
    for (const [name, table] of Object.entries(FAX_CODE_TABLES)) {
      for (const a of table) {
        for (const b of table) {
          if (a !== b) expect(b.startsWith(a), `${name}: ${a} prefixes ${b}`).toBe(false);
        }
      }
    }
  });
});

describe.skipIf(rasterHost?.executable === undefined || structureHost?.executable === undefined)('PDFium rasteriser, in a container', () => {
  const workRoot = mkdtempSync(path.join(tmpdir(), 'pdfium-suite-'));
  afterAll(() => rmSync(workRoot, { recursive: true, force: true }));
  const rasterizer = (maxPageBytes = MAX_PAGE_BYTES) =>
    new PdfiumRasterizer({
      launcher: rasterHost?.launcher(workRoot) ?? ({} as never),
      executable: rasterHost?.executable ?? '',
      workRoot,
      timeoutMs: TIMEOUT_MS,
      maxPageBytes,
    });
  const picture = pattern(600, 840);

  it('reports the wrapper version it runs', async () => {
    expect(await rasterizer().availability(call())).toMatchObject({ available: true, version: expect.stringMatching(/^5\./) });
  }, TIMEOUT_MS);

  it('draws a fax, a JBIG2 and an inverted scan as the pictures they are', async () => {
    const document = scanPdf([{ picture, storedAs: 'fax' }, { picture, storedAs: 'jbig2' }, { picture, storedAs: 'inverted' }]);
    const pages = valueOf(
      await rasterizer().renderPages(
        { document, pages: [1, 2, 3].map((pageNumber) => ({ pageNumber, dotsPerInch: 300 })) },
        call(),
      ),
    );
    expect(pages.map((page) => [page.pageNumber, page.format, page.widthPx, page.heightPx, page.dotsPerInch])).toEqual([
      [1, 'png', 600, 840, 300],
      [2, 'png', 600, 840, 300],
      [3, 'png', 600, 840, 300],
    ]);
    for (const page of pages) expect(disagreement(page.image, picture), `page ${String(page.pageNumber)}`).toBeLessThan(0.001);
  }, TIMEOUT_MS);

  it('draws pages in the order asked for, at each one\u2019s own resolution', async () => {
    const document = scanPdf([{ picture, storedAs: 'fax' }, { picture, storedAs: 'fax' }]);
    const pages = valueOf(
      await rasterizer().renderPages({ document, pages: [{ pageNumber: 2, dotsPerInch: 150 }, { pageNumber: 1, dotsPerInch: 300 }] }, call()),
    );
    expect(pages.map((page) => [page.pageNumber, page.widthPx, page.heightPx])).toEqual([
      [2, 300, 420],
      [1, 600, 840],
    ]);
  }, TIMEOUT_MS);

  it('draws a rotated page upright in its own space, where its picture is', async () => {
    const document = scanPdf([{ picture, storedAs: 'fax', rotate: 90 }]);
    const [page] = valueOf(await rasterizer().renderPages({ document, pages: [{ pageNumber: 1, dotsPerInch: 300 }] }, call()));
    expect(page).toMatchObject({ widthPx: 600, heightPx: 840 });
    expect(disagreement(page?.image ?? new Uint8Array(), picture)).toBeLessThan(0.001);
  }, TIMEOUT_MS);

  it('refuses a page that would be larger than its byte limit, before drawing it', async () => {
    const document = scanPdf([{ picture, storedAs: 'fax' }]);
    const outcome = await rasterizer(600 * 840 - 1).renderPages({ document, pages: [{ pageNumber: 1, dotsPerInch: 300 }] }, call());
    expect(outcome).toEqual({
      status: 'failed',
      error: { kind: 'UnsupportedFormat', detail: { detected: 'pdf', accepted: ['pdf'], feature: 'expands-beyond-limit' } },
    });
  }, TIMEOUT_MS);

  it('refuses a page the document does not have, and a request it cannot draw', async () => {
    const document = scanPdf([{ picture, storedAs: 'fax' }]);
    expect(await rasterizer().renderPages({ document, pages: [{ pageNumber: 2, dotsPerInch: 300 }] }, call())).toMatchObject({
      status: 'failed',
      error: { kind: 'InvalidInput', detail: { expectation: 'page-selection' } },
    });
    expect(await rasterizer().renderPages({ document, pages: [] }, call())).toMatchObject({ error: { kind: 'InvalidInput' } });
    expect(
      await rasterizer().renderPages({ document, pages: [{ pageNumber: 1, dotsPerInch: 300 }, { pageNumber: 1, dotsPerInch: 150 }] }, call()),
    ).toMatchObject({ error: { kind: 'InvalidInput', detail: { expectation: 'page-selection' } } });
    expect(await rasterizer().renderPages({ document, pages: [{ pageNumber: 1, dotsPerInch: 0 }] }, call())).toMatchObject({
      error: { kind: 'InvalidInput', detail: { expectation: 'numeric-value' } },
    });
  }, TIMEOUT_MS);

  it('calls a document it cannot open corrupt, and an encrypted one locked', async () => {
    const garbage = new TextEncoder().encode('%PDF-1.7\nnot really a document\n');
    expect(await rasterizer().renderPages({ document: garbage, pages: [{ pageNumber: 1, dotsPerInch: 300 }] }, call())).toEqual({
      status: 'failed',
      error: { kind: 'CorruptDocument', detail: { stage: 'header' } },
    });
    const structure = new QpdfStructureTool({
      launcher: structureHost?.launcher(workRoot) ?? ({} as never),
      executable: structureHost?.executable ?? '',
      workRoot,
      timeoutMs: TIMEOUT_MS,
    });
    const locked = valueOf(
      await structure.encrypt(
        { document: scanPdf([{ picture, storedAs: 'fax' }]), openPassword: 'open sesame', permissionsPassword: 'owner', permissions: ALL_PERMISSIONS },
        call(),
      ),
    );
    expect(await rasterizer().renderPages({ document: locked, pages: [{ pageNumber: 1, dotsPerInch: 300 }] }, call())).toEqual({
      status: 'failed',
      error: { kind: 'PasswordRequired', detail: {} },
    });
  }, TIMEOUT_MS);

  it('answers a cancelled request as aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const outcome = await rasterizer().renderPages(
      { document: scanPdf([{ picture, storedAs: 'fax' }]), pages: [{ pageNumber: 1, dotsPerInch: 300 }] },
      { signal: controller.signal },
    );
    expect(outcome).toEqual({ status: 'aborted' });
  }, TIMEOUT_MS);

  it('leaves no working files behind', () => {
    expect(readdirSync(workRoot)).toEqual([]);
  });
});
