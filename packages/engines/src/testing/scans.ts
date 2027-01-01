/**
 * Scanned documents for the OCR suites — FR-208. Never for production.
 *
 * A scan is a picture of a page, and a picture of text is what the recogniser has to be
 * tested against, so the pictures are real: LibreOffice renders a line of text to a 300 dpi
 * page in the engines image, as JPEG and as PNG. Everything else is built here from those —
 * the PNG decoded to raw pixels for the Flate-encoded variants — and wrapped in the smallest
 * PDF that carries it, one picture to a page, the way a scanner writes one.
 *
 * The text a finished document carries is read back from qpdf's JSON rather than from any
 * text extractor: there is none in the image that is not GPL, and the layer Tesseract writes
 * spells each glyph as its UTF-16 code, so the words can be read straight out of the content.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

import { launch, type Launcher } from '../process/launcher.js';
import { group4, jbig2 } from './fax.js';
import { withWorkspace } from '../process/workspace.js';

const TIMEOUT_MS = 60_000; // config-exempt: bound on a test-setup program

/** A page of text as pictures, at the size of A4 at 300 dpi. */
export interface RenderedPage {
  readonly jpeg: Uint8Array;
  readonly png: Uint8Array;
}

/** A4 at 300 dpi, which is what a scanner is usually set to. */
export const PAGE_PIXELS = { width: 2480, height: 3508 } as const;

/** Render a line of text as a scanned page would show it, with LibreOffice in the image. */
export function renderPage(launcher: Launcher, soffice: string, workRoot: string, text: string): Promise<RenderedPage> {
  return withWorkspace(workRoot, async (directory) => {
    await writeFile(path.join(directory, 'page.txt'), `${text}\n`);
    const size = `{"PixelWidth":{"type":"long","value":"${PAGE_PIXELS.width}"},"PixelHeight":{"type":"long","value":"${PAGE_PIXELS.height}"}}`;
    for (const [format, filter] of [['jpg', 'writer_jpg_Export'], ['png', 'writer_png_Export']] as const) {
      const result = await launch(launcher, {
        executable: soffice,
        args: ['-env:UserInstallation=file:///tmp/lo-scans', '--headless', '--convert-to', `${format}:${filter}:${size}`, 'page.txt'],
        cwd: directory,
        timeoutMs: TIMEOUT_MS,
        signal: new AbortController().signal,
      });
      if (result.exitCode !== 0) throw new Error(`soffice exited ${String(result.exitCode)}`);
    }
    return {
      jpeg: new Uint8Array(await readFile(path.join(directory, 'page.jpg'))),
      png: new Uint8Array(await readFile(path.join(directory, 'page.png'))),
    };
  });
}

export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly channels: 1 | 3;
  readonly bitsPerComponent: 1 | 8;
  readonly data: Uint8Array;
}

/** A PNG's pixels, for the 8-bit grey and RGB images LibreOffice writes. */
export function decodePng(png: Uint8Array): Pixels {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  let colourType = 0;
  const data: Uint8Array[] = [];
  while (at < png.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      if (png[at + 16] !== 8) throw new Error('only 8-bit PNGs are decoded here');
      colourType = png[at + 17] ?? 0;
    } else if (type === 'IDAT') {
      data.push(png.subarray(at + 8, at + 8 + length));
    }
    at += 12 + length;
  }
  const channels = colourType === 2 ? 3 : colourType === 6 ? 4 : colourType === 0 ? 1 : 0;
  if (channels === 0) throw new Error('unsupported PNG colour type');
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const out = new Uint8Array(stride * height);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[row * (stride + 1) + 1 + x] ?? 0;
      const left = x >= channels ? (out[row * stride + x - channels] ?? 0) : 0;
      const up = row > 0 ? (out[(row - 1) * stride + x] ?? 0) : 0;
      const corner = row > 0 && x >= channels ? (out[(row - 1) * stride + x - channels] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter] ?? 0;
      out[row * stride + x] = (value + predicted) & 0xff;
    }
  }
  if (channels === 4) {
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i += 1) rgb.set(out.subarray(i * 4, i * 4 + 3), i * 3);
    return { width, height, channels: 3, bitsPerComponent: 8, data: rgb };
  }
  return { width, height, channels, bitsPerComponent: 8, data: out };
}

/** The same picture in grey. */
export function toGrey(pixels: Pixels): Pixels {
  if (pixels.channels === 1) return pixels;
  const grey = new Uint8Array(pixels.width * pixels.height);
  for (let i = 0; i < grey.length; i += 1) {
    const r = pixels.data[i * 3] ?? 0;
    const g = pixels.data[i * 3 + 1] ?? 0;
    const b = pixels.data[i * 3 + 2] ?? 0;
    grey[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return { ...pixels, channels: 1, data: grey };
}

/** The same picture in black and white, one bit a pixel, 0 as black, as a fax scanner stores it. */
export function toBilevel(pixels: Pixels): Pixels {
  const grey = toGrey(pixels);
  const rowBytes = Math.ceil(grey.width / 8);
  const bits = new Uint8Array(rowBytes * grey.height);
  for (let y = 0; y < grey.height; y += 1) {
    for (let x = 0; x < grey.width; x += 1) {
      if ((grey.data[y * grey.width + x] ?? 0) >= 128) {
        const index = y * rowBytes + (x >> 3);
        bits[index] = (bits[index] ?? 0) | (0x80 >> (x & 7));
      }
    }
  }
  return { ...grey, bitsPerComponent: 1, data: bits };
}

export interface ScanPage {
  readonly picture: { readonly jpeg: Uint8Array; readonly width: number; readonly height: number; readonly channels: 1 | 3 } | Pixels;
  readonly rotate?: number;
  /** Draw the picture inset from the page's edges, as a page that is not a scan would. */
  readonly inset?: boolean;
  /** Give the page a font and a line of real text, as an already searchable page has. */
  readonly withText?: boolean;
  /**
   * For a 1-bit picture, how it is stored, as scanners do: CCITT Group 4 fax, JBIG2, or
   * Flate-compressed with its samples inverted and a `/Decode [1 0]` that turns them back.
   * Flate-compressed as they are, by default.
   */
  readonly storedAs?: 'fax' | 'jbig2' | 'inverted';
}

/** A 1-bit picture's image dictionary entries and data, as `storedAs` says to store it. */
function bilevelStream(picture: Pixels, storedAs: NonNullable<ScanPage['storedAs']>): { readonly entries: string; readonly data: Uint8Array } {
  const { width, height } = picture;
  switch (storedAs) {
    case 'fax':
      return {
        entries: `/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns ${width} /Rows ${height} /BlackIs1 false >>`,
        data: group4(picture),
      };
    case 'jbig2':
      return { entries: '/Filter /JBIG2Decode', data: jbig2(picture) };
    case 'inverted':
      return { entries: '/Filter /FlateDecode /Decode [1 0]', data: deflateSync(picture.data.map((byte) => byte ^ 0xff)) };
  }
}

/** The smallest PDF holding these pages, each one picture filling a page at 300 dpi. */
export function scanPdf(pages: readonly ScanPage[], info: Readonly<Record<string, string>> = {}): Uint8Array {
  const objects: Uint8Array[] = [];
  const enc = new TextEncoder();
  const add = (body: Uint8Array | string): number => {
    objects.push(typeof body === 'string' ? enc.encode(body) : body);
    return objects.length;
  };
  const stream = (dictionary: string, data: Uint8Array): Uint8Array =>
    Uint8Array.from([...enc.encode(`<< ${dictionary} /Length ${data.length} >>\nstream\n`), ...data, ...enc.encode('\nendstream')]);

  const catalog = add('');
  const tree = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids: number[] = [];
  for (const page of pages) {
    const { picture } = page;
    const width = picture.width;
    const height = picture.height;
    const space = picture.channels === 3 ? '/DeviceRGB' : '/DeviceGray';
    const stored = page.storedAs !== undefined && !('jpeg' in picture) && picture.bitsPerComponent === 1 ? bilevelStream(picture, page.storedAs) : undefined;
    const image =
      stored !== undefined
        ? add(stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 1 ${stored.entries}`, stored.data))
        : 'jpeg' in picture
        ? add(stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode`, picture.jpeg))
        : add(
            stream(
              `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${space} /BitsPerComponent ${picture.bitsPerComponent} /Filter /FlateDecode`,
              deflateSync(picture.data),
            ),
          );
    const pw = (width * 72) / 300;
    const ph = (height * 72) / 300;
    const drawing = page.inset
      ? `q ${(pw * 0.8).toFixed(3)} 0 0 ${(ph * 0.8).toFixed(3)} ${(pw * 0.1).toFixed(3)} ${(ph * 0.1).toFixed(3)} cm /Im0 Do Q`
      : `q ${pw.toFixed(3)} 0 0 ${ph.toFixed(3)} 0 0 cm /Im0 Do Q`;
    const text = page.withText ? ' BT /F1 12 Tf 72 72 Td (Already searchable) Tj ET' : '';
    const contents = add(stream('', enc.encode(drawing + text)));
    const fonts = page.withText ? ` /Font << /F1 ${font} 0 R >>` : '';
    kids.push(
      add(
        `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${pw.toFixed(3)} ${ph.toFixed(3)}]${page.rotate === undefined ? '' : ` /Rotate ${page.rotate}`} /Resources << /XObject << /Im0 ${image} 0 R >>${fonts} >> /Contents ${contents} 0 R >>`,
      ),
    );
  }
  objects[catalog - 1] = enc.encode(`<< /Type /Catalog /Pages ${tree} 0 R >>`);
  objects[tree - 1] = enc.encode(`<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const entries = Object.entries(info);
  const infoRef = entries.length === 0 ? undefined : add(`<< ${entries.map(([key, value]) => `/${key} (${value})`).join(' ')} >>`);

  const chunks: Uint8Array[] = [enc.encode('%PDF-1.7\n')];
  let size = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(size);
    const framed = Uint8Array.from([...enc.encode(`${index + 1} 0 obj\n`), ...body, ...enc.encode('\nendobj\n')]);
    chunks.push(framed);
    size += framed.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${infoRef === undefined ? '' : ` /Info ${infoRef} 0 R`} >>\nstartxref\n${size}\n%%EOF\n`;
  chunks.push(enc.encode(xref + trailer));
  const out = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export interface DocumentReading {
  readonly pageCount: number;
  /** Each page's own `/Rotate`, or 0. */
  readonly rotations: readonly number[];
  /** The invisible text (rendering mode 3) anywhere in the document, as the words it spells. */
  readonly invisibleText: string;
  /** Every `cm` matrix in a page's content, in order, as six numbers. */
  readonly pageMatrices: readonly (readonly number[][])[];
  readonly info: Readonly<Record<string, unknown>> | undefined;
}

type Dictionary = Readonly<Record<string, unknown>>;
const isDictionary = (value: unknown): value is Dictionary => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read a finished document back with qpdf, for what a suite asserts about it. */
export function readDocument(launcher: Launcher, qpdf: string, workRoot: string, document: Uint8Array): Promise<DocumentReading> {
  return withWorkspace(workRoot, async (directory) => {
    await writeFile(path.join(directory, 'document.pdf'), document);
    const result = await launch(launcher, {
      executable: qpdf,
      args: ['document.pdf', 'dump.json', '--json-output=2', '--json-stream-data=inline', '--decode-level=generalized'],
      cwd: directory,
      timeoutMs: TIMEOUT_MS,
      signal: new AbortController().signal,
    });
    if (result.exitCode !== 0 && result.exitCode !== 3) throw new Error(`qpdf exited ${String(result.exitCode)}`);
    const parsed: unknown = JSON.parse(await readFile(path.join(directory, 'dump.json'), 'utf8'));
    const section = isDictionary(parsed) ? parsed['qpdf'] : undefined;
    const objects = Array.isArray(section) ? (section as readonly unknown[])[1] : undefined;
    if (!isDictionary(objects)) throw new Error('not a qpdf JSON dump');
    const value = (ref: unknown): Dictionary | undefined => {
      const object = typeof ref === 'string' ? objects[ref === 'trailer' ? ref : `obj:${ref}`] : undefined;
      return isDictionary(object) && isDictionary(object['value']) ? object['value'] : undefined;
    };
    const streamText = (ref: unknown): string => {
      const object = typeof ref === 'string' ? objects[`obj:${ref}`] : undefined;
      const stream = isDictionary(object) ? object['stream'] : undefined;
      const data = isDictionary(stream) ? stream['data'] : undefined;
      return typeof data === 'string' ? Buffer.from(data, 'base64').toString('latin1') : '';
    };

    const trailer = value('trailer') ?? {};
    const root = value(trailer['/Root']) ?? {};
    const pages: Dictionary[] = [];
    const walk = (ref: unknown): void => {
      const node = value(ref);
      if (node === undefined) return;
      const kids = node['/Kids'];
      if (Array.isArray(kids)) kids.forEach(walk);
      else pages.push(node);
    };
    walk(root['/Pages']);

    const invisible: string[] = [];
    for (const object of Object.values(objects)) {
      const stream = isDictionary(object) ? object['stream'] : undefined;
      const data = isDictionary(stream) ? stream['data'] : undefined;
      if (typeof data !== 'string') continue;
      const content = Buffer.from(data, 'base64').toString('latin1');
      if (!/\b3 Tr\b/.test(content)) continue;
      for (const [, hex] of content.matchAll(/<([0-9A-Fa-f]+)>/g)) {
        const bytes = Buffer.from(hex ?? '', 'hex');
        let words = '';
        for (let i = 0; i + 1 < bytes.length; i += 2) words += String.fromCharCode(bytes.readUInt16BE(i));
        invisible.push(words);
      }
    }

    return {
      pageCount: pages.length,
      rotations: pages.map((page) => (typeof page['/Rotate'] === 'number' ? page['/Rotate'] : 0)),
      invisibleText: invisible.join('').replace(/\s+/g, ' ').trim(),
      pageMatrices: pages.map((page) => {
        const contents = Array.isArray(page['/Contents']) ? page['/Contents'] : [page['/Contents']];
        const text = contents.map(streamText).join('\n');
        return [...text.matchAll(/((?:[-+]?[\d.]+\s+){6})cm/g)].map((match) => (match[1] ?? '').trim().split(/\s+/).map(Number));
      }),
      info: value(trailer['/Info']),
    };
  });
}
