/**
 * Scans made searchable, end to end in the engines image — FR-208, FR-227, FR-800.
 *
 * Real pictures of real text: LibreOffice renders a line at 300 dpi, the suite wraps the
 * picture as a scanned PDF in each encoding `scannedPages` claims to read, and the real qpdf
 * and Tesseract adapters find the scans, recognise them and lay the words over them. What
 * comes out is read back with qpdf: the words are there, invisibly; the page looks as it did;
 * a rotated page keeps its rotation with the words still on the picture; and nothing about
 * the document that the visitor did not ask to change has changed.
 *
 * Container-only. On a machine without the engines image it skips, and CI fails a skipped
 * suite under this directory (`scripts/check-required-suites.mjs`).
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { EngineOutcome } from '../capabilities/engine.js';
import type { ScannedPage } from '../capabilities/pdf-structure-tool.js';
import { PdfiumRasterizer } from '../pdfium/pdfium.js';
import { TesseractOcrEngine } from '../tesseract/tesseract.js';
import { engineHosts } from '../testing/hosts.js';
import { decodePng, readDocument, renderPage, scanPdf, toBilevel, toGrey, type RenderedPage } from '../testing/scans.js';
import { QpdfStructureTool } from './qpdf.js';

const TIMEOUT_MS = 180_000; // config-exempt: bound on a container test that renders and recognises pages
const WORDS = 'Quarterly scan of invoices';

const container = async (program: 'pdf-structure' | 'office-conversion' | 'ocr' | 'rasterize') =>
  (await engineHosts(program)).find((host) => host.name === 'container');
const structureHost = await container('pdf-structure');
const officeHost = await container('office-conversion');
const ocrHost = await container('ocr');
const rasterHost = await container('rasterize');
const ready =
  structureHost?.executable !== undefined &&
  officeHost?.executable !== undefined &&
  ocrHost?.executable !== undefined &&
  rasterHost?.executable !== undefined;

function valueOf<T>(outcome: EngineOutcome<T>): T {
  if (outcome.status !== 'completed') throw new Error(`expected completed, got ${JSON.stringify(outcome)}`);
  return outcome.value;
}

const call = () => ({ signal: new AbortController().signal });

describe.skipIf(!ready)('OCR PDF, in a container', () => {
  const workRoot = mkdtempSync(path.join(tmpdir(), 'scan-suite-'));
  const structure = new QpdfStructureTool({
    launcher: structureHost?.launcher(workRoot) ?? ({} as never),
    executable: structureHost?.executable ?? '',
    workRoot,
    timeoutMs: TIMEOUT_MS,
  });
  const ocr = new TesseractOcrEngine({
    launcher: ocrHost?.launcher(workRoot) ?? ({} as never),
    executable: ocrHost?.executable ?? '',
    workRoot,
    timeoutMs: TIMEOUT_MS,
    languages: ['english', 'urdu'],
  });
  const rasterizer = new PdfiumRasterizer({
    launcher: rasterHost?.launcher(workRoot) ?? ({} as never),
    executable: rasterHost?.executable ?? '',
    workRoot,
    timeoutMs: TIMEOUT_MS,
    maxPageBytes: 250_000_000, // config-exempt: the production decompression budget, API_MAX_DECOMPRESSED_MB
  });
  let page: RenderedPage;

  beforeAll(async () => {
    page = await renderPage(officeHost?.launcher(workRoot) ?? ({} as never), officeHost?.executable ?? '', workRoot, WORDS);
  }, TIMEOUT_MS);
  afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

  const jpegPage = () => {
    const { width, height } = decodePng(page.png);
    return { jpeg: page.jpeg, width, height, channels: 3 as const };
  };

  /** Find, draw what qpdf does not decode, recognise and overlay, as the worker does. */
  async function makeSearchable(document: Uint8Array): Promise<Uint8Array> {
    const scanned = valueOf(await structure.scannedPages({ document }, call()));
    const drawn: ScannedPage[] =
      scanned.undecoded.length === 0
        ? []
        : valueOf(
            await rasterizer.renderPages({ document, pages: scanned.undecoded.map(({ pageNumber, dotsPerInch }) => ({ pageNumber, dotsPerInch })) }, call()),
          ).map((image, index) => ({ ...image, rotate: scanned.undecoded[index]?.rotate ?? 0 }));
    const pages = [...scanned.pages, ...drawn].sort((a, b) => a.pageNumber - b.pageNumber);
    const layer = valueOf(await ocr.textLayer({ pages, languages: ['english'] }, call()));
    return valueOf(
      await structure.overlayTextLayer({ document, layer, pages: pages.map(({ pageNumber, rotate }) => ({ pageNumber, rotate })) }, call()),
    );
  }

  const read = (document: Uint8Array) =>
    readDocument(structureHost?.launcher(workRoot) ?? ({} as never), structureHost?.executable ?? '', workRoot, document);

  it('finds a JPEG scan and hands back the JPEG as it was stored', async () => {
    const scanned = valueOf(await structure.scannedPages({ document: scanPdf([{ picture: jpegPage() }]) }, call()));
    expect(scanned.pageCount).toBe(1);
    expect(scanned.unreadable).toBe(0);
    expect(scanned.undecoded).toEqual([]);
    expect(scanned.pages).toHaveLength(1);
    expect(scanned.pages[0]).toMatchObject({ pageNumber: 1, rotate: 0, format: 'jpg', dotsPerInch: 300 });
    expect(scanned.pages[0]?.image).toEqual(page.jpeg);
  }, TIMEOUT_MS);

  it('reads raw RGB, grey and black-and-white scans as PNG', async () => {
    const rgb = decodePng(page.png);
    const document = scanPdf([{ picture: rgb }, { picture: toGrey(rgb) }, { picture: toBilevel(rgb) }]);
    const scanned = valueOf(await structure.scannedPages({ document }, call()));
    expect(scanned.pages.map((p) => [p.pageNumber, p.format, p.dotsPerInch])).toEqual([
      [1, 'png', 300],
      [2, 'png', 300],
      [3, 'png', 300],
    ]);
  }, TIMEOUT_MS);

  it('places a fax, JBIG2 or inverted scan without extracting it, for the rasteriser to draw', async () => {
    const bilevel = toBilevel(decodePng(page.png));
    const document = scanPdf([
      { picture: bilevel, storedAs: 'fax' },
      { picture: bilevel, storedAs: 'jbig2', rotate: 90 },
      { picture: bilevel, storedAs: 'inverted' },
      { picture: bilevel, storedAs: 'fax', inset: true },
    ]);
    const scanned = valueOf(await structure.scannedPages({ document }, call()));
    expect(scanned).toEqual({
      pageCount: 4,
      pages: [],
      undecoded: [
        { pageNumber: 1, rotate: 0, dotsPerInch: 300 },
        { pageNumber: 2, rotate: 90, dotsPerInch: 300 },
        { pageNumber: 3, rotate: 0, dotsPerInch: 300 },
      ],
      unreadable: 0,
    });
  }, TIMEOUT_MS);

  it('makes fax, JBIG2 and inverted scans searchable, a rotated one with its words on its picture', async () => {
    const bilevel = toBilevel(decodePng(page.png));
    const document = scanPdf([
      { picture: bilevel, storedAs: 'fax' },
      { picture: bilevel, storedAs: 'jbig2', rotate: 90 },
      { picture: bilevel, storedAs: 'inverted' },
    ]);
    const reading = await read(await makeSearchable(document));
    expect(reading.rotations).toEqual([0, 90, 0]);
    for (const word of WORDS.split(' ')) {
      expect(reading.invisibleText.split(word).length - 1, word).toBeGreaterThanOrEqual(3);
    }
  }, TIMEOUT_MS);

  it('leaves out a page that already has text, and one whose picture does not fill it', async () => {
    const document = scanPdf([{ picture: jpegPage(), withText: true }, { picture: jpegPage(), inset: true }, { picture: jpegPage() }]);
    const scanned = valueOf(await structure.scannedPages({ document }, call()));
    expect(scanned.pageCount).toBe(3);
    expect(scanned.pages.map((p) => p.pageNumber)).toEqual([3]);
  }, TIMEOUT_MS);

  it('makes every kind of scan searchable, with the words it shows', async () => {
    const rgb = decodePng(page.png);
    const document = scanPdf([{ picture: jpegPage() }, { picture: toGrey(rgb) }, { picture: toBilevel(rgb) }]);
    const reading = await read(await makeSearchable(document));
    expect(reading.pageCount).toBe(3);
    for (const word of WORDS.split(' ')) {
      expect(reading.invisibleText.split(word).length - 1, word).toBeGreaterThanOrEqual(3);
    }
  }, TIMEOUT_MS);

  it('keeps a rotated page rotated, and the words on the picture rather than turned with the view', async () => {
    const document = scanPdf([{ picture: jpegPage(), rotate: 90 }, { picture: jpegPage(), rotate: 270 }, { picture: jpegPage() }]);
    const reading = await read(await makeSearchable(document));
    expect(reading.rotations).toEqual([90, 270, 0]);
    expect(reading.invisibleText).toContain('Quarterly');
    // Every matrix on every page is upright: qpdf, left to itself, turns the layer to match
    // the view, which on a rotated page would put the words across the picture.
    for (const matrices of reading.pageMatrices) {
      for (const [, b, c] of matrices) {
        expect(Math.abs(b ?? 0)).toBeLessThan(1e-6);
        expect(Math.abs(c ?? 0)).toBeLessThan(1e-6);
      }
    }
  }, TIMEOUT_MS);

  it('changes nothing about the document but its text (FR-800 to FR-802)', async () => {
    const document = scanPdf([{ picture: jpegPage() }], { Title: 'Invoices', Author: 'Accounts' });
    const before = await read(document);
    const after = await read(await makeSearchable(document));
    expect(after.info).toEqual(before.info);
    expect(Object.keys(after.info ?? {})).not.toContain('/Producer');
  }, TIMEOUT_MS);

  it('finds nothing to do in a document with no scans', async () => {
    const scanned = valueOf(await structure.scannedPages({ document: scanPdf([{ picture: jpegPage(), withText: true }]) }, call()));
    expect(scanned.pages).toEqual([]);
  }, TIMEOUT_MS);

  it('leaves no working files behind', () => {
    expect(readdirSync(workRoot)).toEqual([]);
  });
});
