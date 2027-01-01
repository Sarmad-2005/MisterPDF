/**
 * Which pages of a PDF are scans, and the picture each one is — FR-208.
 *
 * OCR PDF writes a text layer over scanned pages, and a scanned page is a particular shape: a
 * page with no fonts of its own, drawing exactly one picture, edge to edge. That is what a
 * scanner or a phone's scanning app produces, and it is the only shape this recognises,
 * because the text layer is fitted to the page and is only in the right place if the picture
 * fills it. A page that already carries text is left as it is: recognising it again would put
 * a second copy of every word under the first.
 *
 * Pure functions over qpdf's JSON (`--json-output`) and over the bytes qpdf extracts, so the
 * reasoning is tested without a container. Nothing here parses the PDF file itself; qpdf does
 * that, in the job's container (FR-227). What is read here is qpdf's description of it, and a
 * page's content stream, which is tokenised only far enough to find where the picture is drawn.
 *
 * ## What a picture may be encoded as
 *
 * JPEG, which Tesseract reads directly, and uncompressed or Flate-compressed pixels in grey or
 * RGB at 8 bits, or grey at 1 bit, which are written out as PNG. Anything else — fax (CCITT),
 * JBIG2, JPEG 2000, a palette, CMYK, a decode array that inverts the samples — is `foreign`:
 * still a scan, whose picture qpdf does not decode and this module does not guess at. Those
 * pages are drawn by the rasteriser instead, which decodes by drawing the page as a reader
 * shows it (`capabilities/page-rasterizer.ts`).
 */

import type { PixelEncoding } from '../images/png.js';

type Dictionary = Readonly<Record<string, unknown>>;

/** A page's box, `[left, bottom, right, top]` in points. */
export type Box = readonly [number, number, number, number];

export type ScanEncoding =
  | { readonly kind: 'jpeg' }
  | PixelEncoding
  /** A scan in an encoding read by drawing the page rather than by extracting the picture. */
  | { readonly kind: 'foreign' };

export interface ScanCandidate {
  /** One-based, as qpdf's page ranges count. */
  readonly pageNumber: number;
  readonly rotate: 0 | 90 | 180 | 270;
  /** The box the page is shown in: its crop box, or its media box where it has none. */
  readonly box: Box;
  /** The content streams, in order, as `N G R` references. */
  readonly contents: readonly string[];
  readonly image: {
    readonly ref: string;
    /** Its name in the page's resources, as the content stream refers to it (`/Im0`). */
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly encoding: ScanEncoding;
  };
}

export interface ScanPlan {
  readonly pageCount: number;
  readonly candidates: readonly ScanCandidate[];
}

const isDictionary = (value: unknown): value is Dictionary =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isReference = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+ \d+ R$/.test(value);

/** The object number of a reference, which is what qpdf names an extracted stream's file by. */
export const objectNumber = (ref: string): string => ref.split(' ')[0] ?? '';

/** qpdf's JSON dump, as the two parts this reads. */
interface Dump {
  /** An object's value: a dictionary, array, or scalar; for a stream, its dictionary. */
  resolve(value: unknown): unknown;
  readonly trailer: Dictionary | undefined;
}

function dumpOf(objects: Dictionary): Dump {
  const entry = (ref: string): unknown => {
    const object = objects[`obj:${ref}`];
    if (!isDictionary(object)) return undefined;
    if ('value' in object) return object['value'];
    const stream = object['stream'];
    return isDictionary(stream) ? stream['dict'] : undefined;
  };
  const trailerEntry = objects['trailer'];
  const trailer = isDictionary(trailerEntry) && isDictionary(trailerEntry['value']) ? trailerEntry['value'] : undefined;
  return {
    // A chain of references is followed a bounded number of times, so a loop cannot hold it.
    resolve(value) {
      let current = value;
      for (let hops = 0; hops < 8 && isReference(current); hops += 1) current = entry(current);
      return isReference(current) ? undefined : current;
    },
    trailer,
  };
}

const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

function boxOf(dump: Dump, value: unknown): Box | undefined {
  const resolved = dump.resolve(value);
  if (!Array.isArray(resolved) || resolved.length !== 4) return undefined;
  const [a, b, c, d] = resolved.map((entry) => number(dump.resolve(entry)));
  if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined;
  const box: Box = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  return box[2] - box[0] > 0 && box[3] - box[1] > 0 ? box : undefined;
}

/** The page's leaves in order, with the attributes a page may inherit (ISO 32000-1 7.7.3.4). */
function pagesOf(dump: Dump): readonly { readonly ref: string; readonly page: Dictionary; readonly inherited: Dictionary }[] {
  const pages: { ref: string; page: Dictionary; inherited: Dictionary }[] = [];
  const root = dump.resolve(dump.trailer?.['/Root']);
  if (!isDictionary(root)) return pages;
  const seen = new Set<string>();
  const INHERITABLE = ['/Resources', '/MediaBox', '/CropBox', '/Rotate'];

  const walk = (ref: unknown, inherited: Dictionary, depth: number): void => {
    if (!isReference(ref) || seen.has(ref) || depth > 64) return;
    seen.add(ref);
    const node = dump.resolve(ref);
    if (!isDictionary(node)) return;
    const here: Record<string, unknown> = { ...inherited };
    for (const key of INHERITABLE) if (key in node) here[key] = node[key];
    const kids = dump.resolve(node['/Kids']);
    if (node['/Type'] === '/Pages' || Array.isArray(kids)) {
      if (Array.isArray(kids)) for (const kid of kids) walk(kid, here, depth + 1);
      return;
    }
    pages.push({ ref, page: node, inherited: here });
  };
  walk(root['/Pages'], {}, 0);
  return pages;
}

const FOREIGN: ScanEncoding = Object.freeze({ kind: 'foreign' });

function encodingOf(dump: Dump, image: Dictionary): ScanEncoding | 'not-a-scan' {
  if (image['/ImageMask'] === true) return 'not-a-scan';
  const rawFilters = dump.resolve(image['/Filter']);
  const filters = (Array.isArray(rawFilters) ? rawFilters : rawFilters === undefined ? [] : [rawFilters]).map((f) => dump.resolve(f));
  const decode = dump.resolve(image['/Decode']);
  if (decode !== undefined && decode !== null) return FOREIGN;

  const last = filters.at(-1);
  const leading = filters.slice(0, -1);
  if (last === '/DCTDecode' && leading.every((filter) => filter === '/FlateDecode')) return { kind: 'jpeg' };
  if (!filters.every((filter) => filter === '/FlateDecode')) return FOREIGN;

  const bits = number(dump.resolve(image['/BitsPerComponent']));
  const channels = channelsOf(dump, image['/ColorSpace']);
  if (channels === undefined) return FOREIGN;
  if (bits === 8) return { kind: 'pixels', channels, bitsPerComponent: 8 };
  if (bits === 1 && channels === 1) return { kind: 'pixels', channels, bitsPerComponent: 1 };
  return FOREIGN;
}

/** Grey or RGB, in any of the spellings a PDF has for them; anything else is not read here. */
function channelsOf(dump: Dump, value: unknown): 1 | 3 | undefined {
  const space = dump.resolve(value);
  if (space === '/DeviceGray' || space === '/CalGray' || space === '/G') return 1;
  if (space === '/DeviceRGB' || space === '/CalRGB' || space === '/RGB') return 3;
  if (Array.isArray(space)) {
    const family = dump.resolve(space[0]);
    if (family === '/CalGray') return 1;
    if (family === '/CalRGB') return 3;
    if (family === '/ICCBased') {
      const profile = dump.resolve(space[1]);
      const components = isDictionary(profile) ? number(dump.resolve(profile['/N'])) : undefined;
      if (components === 1) return 1;
      if (components === 3) return 3;
    }
  }
  return undefined;
}

const rotationOf = (value: unknown): 0 | 90 | 180 | 270 => {
  const degrees = typeof value === 'number' && Number.isInteger(value) ? ((value % 360) + 360) % 360 : 0;
  return degrees === 90 || degrees === 180 || degrees === 270 ? degrees : 0;
};

/**
 * The pages that look like scans, from `qpdf --json-output` with stream data left out.
 *
 * Whether each picture actually fills its page is not known yet: that needs the content
 * stream, which is read afterwards (`placementOf`).
 */
export function planScan(json: unknown): ScanPlan | undefined {
  const section = isDictionary(json) ? json['qpdf'] : undefined;
  const objects = Array.isArray(section) ? (section as readonly unknown[])[1] : undefined;
  if (!isDictionary(objects)) return undefined;
  const dump = dumpOf(objects);
  const pages = pagesOf(dump);
  if (pages.length === 0) return undefined;

  const candidates: ScanCandidate[] = [];
  pages.forEach(({ page, inherited }, index) => {
    const resources = dump.resolve(inherited['/Resources']);
    if (!isDictionary(resources)) return;
    const fonts = dump.resolve(resources['/Font']);
    if (isDictionary(fonts) && Object.keys(fonts).length > 0) return;
    const xobjects = dump.resolve(resources['/XObject']);
    if (!isDictionary(xobjects)) return;
    const entries = Object.entries(xobjects);
    if (entries.length !== 1) return;
    const [name, ref] = entries[0] ?? [];
    if (name === undefined || !isReference(ref)) return;
    const image = dump.resolve(ref);
    if (!isDictionary(image) || image['/Subtype'] !== '/Image') return;
    const width = number(dump.resolve(image['/Width']));
    const height = number(dump.resolve(image['/Height']));
    if (width === undefined || height === undefined || width < 1 || height < 1) return;

    const encoding = encodingOf(dump, image);
    if (encoding === 'not-a-scan') return;
    const box = boxOf(dump, inherited['/CropBox']) ?? boxOf(dump, inherited['/MediaBox']);
    if (box === undefined) return;
    const rawContents = dump.resolve(page['/Contents']);
    const contents = (Array.isArray(rawContents) ? rawContents : [page['/Contents']]).filter(isReference);
    if (contents.length === 0) return;
    candidates.push({
      pageNumber: index + 1,
      rotate: rotationOf(dump.resolve(inherited['/Rotate'])),
      box,
      contents,
      image: { ref, name, width, height, encoding },
    });
  });
  return { pageCount: pages.length, candidates };
}

// ---- where the picture is drawn -------------------------------------------------------

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `m` then `n`: the matrix a `cm` operand `m` makes of the current `n` (ISO 32000-1 8.3.4). */
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIMITERS = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const MAX_DEPTH = 64; // config-exempt: graphics-state nesting beyond which a page is not a plain scan

/**
 * The matrix the named picture is drawn with, from the page's content.
 *
 * A tokeniser for the operators that move or draw a picture — `q`, `Q`, `cm`, `Do` — that
 * steps over everything else: strings, names, arrays and dictionaries are skipped as the
 * syntax defines them, and other operators only clear the operands. An inline image (`BI`)
 * holds binary data the syntax does not delimit, so a page with one is not read at all.
 */
export function placementOf(content: Uint8Array, imageName: string): Matrix | undefined {
  let at = 0;
  let ctm: Matrix = IDENTITY;
  const saved: Matrix[] = [];
  let operands: (number | string)[] = [];
  const text = (from: number, to: number): string => String.fromCharCode(...content.subarray(from, to));

  while (at < content.length) {
    const byte = content[at] ?? 0;
    if (WHITESPACE.has(byte)) {
      at += 1;
    } else if (byte === 0x25) {
      while (at < content.length && content[at] !== 0x0a && content[at] !== 0x0d) at += 1;
    } else if (byte === 0x28) {
      let depth = 0;
      for (; at < content.length; at += 1) {
        const c = content[at];
        if (c === 0x5c) at += 1;
        else if (c === 0x28) depth += 1;
        else if (c === 0x29 && --depth === 0) break;
      }
      at += 1;
      operands.push('string');
    } else if (byte === 0x3c && content[at + 1] !== 0x3c) {
      while (at < content.length && content[at] !== 0x3e) at += 1;
      at += 1;
      operands.push('string');
    } else if (byte === 0x2f) {
      const start = at;
      at += 1;
      while (at < content.length && !WHITESPACE.has(content[at] ?? 0) && !DELIMITERS.has(content[at] ?? 0)) at += 1;
      operands.push(text(start, at));
    } else if (DELIMITERS.has(byte)) {
      // `[`, `]`, `<<`, `>>`, `{`, `}`: structure that carries no operand this reads.
      at += byte === 0x3c || byte === 0x3e ? 2 : 1;
      operands.push('structure');
    } else {
      const start = at;
      while (at < content.length && !WHITESPACE.has(content[at] ?? 0) && !DELIMITERS.has(content[at] ?? 0)) at += 1;
      const token = text(start, at);
      const value = Number(token);
      if (token !== '' && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(token) && Number.isFinite(value)) {
        operands.push(value);
        continue;
      }
      switch (token) {
        case 'q':
          if (saved.length >= MAX_DEPTH) return undefined;
          saved.push(ctm);
          break;
        case 'Q':
          ctm = saved.pop() ?? IDENTITY;
          break;
        case 'cm': {
          const m = operands.slice(-6);
          if (m.length === 6 && m.every((v): v is number => typeof v === 'number')) {
            ctm = multiply(m as unknown as Matrix, ctm);
          }
          break;
        }
        case 'Do':
          if (operands.at(-1) === imageName) return ctm;
          break;
        case 'BI':
          return undefined;
        default:
          break;
      }
      operands = [];
    }
  }
  return undefined;
}

/** How far a picture's edge may sit from the page's, as a share of the page. */
const COVERAGE_TOLERANCE = 0.02; // config-exempt: a scanner's rounding of page size to pixels, not a tunable

/**
 * Does a picture drawn with this matrix fill the box, upright?
 *
 * Upright in the page's own space — the page's `/Rotate` is handled by whoever lays the text
 * over it. A picture drawn rotated or mirrored inside the page is not a shape this places text
 * on correctly, so it is not treated as a scan.
 */
export function fillsBox(matrix: Matrix, box: Box): boolean {
  const [a, b, c, d, e, f] = matrix;
  if (a <= 0 || d <= 0) return false;
  if (Math.abs(b) > a * COVERAGE_TOLERANCE || Math.abs(c) > d * COVERAGE_TOLERANCE) return false;
  const width = box[2] - box[0];
  const height = box[3] - box[1];
  const near = (value: number, target: number, span: number) => Math.abs(value - target) <= span * COVERAGE_TOLERANCE;
  return near(e, box[0], width) && near(f, box[1], height) && near(e + a, box[2], width) && near(f + d, box[3], height);
}

/** The resolution a picture has on its page, for the recogniser's size estimates. */
export function dotsPerInchOf(widthPx: number, box: Box): number {
  const POINTS_PER_INCH = 72; // config-exempt: PDF user space unit, ISO 32000-1 8.3.2.3
  return Math.max(1, Math.round(widthPx / ((box[2] - box[0]) / POINTS_PER_INCH)));
}
