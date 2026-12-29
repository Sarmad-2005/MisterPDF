/**
 * Reading a PDF's structure without trusting it — SEC-04, SEC-05.
 *
 * A PDF bomb is a small file whose compressed streams unpack to gigabytes, or whose objects
 * nest deep enough to exhaust a recursive parser's stack. This walks the file's syntax once:
 * it tracks how deep dictionaries and arrays nest, skipping strings and comments as the
 * format defines them, and inflates every `FlateDecode` stream it finds against the
 * upload's decompression allowance — leading chains of `FlateDecode` included, since
 * stacking the filter is how one stream multiplies itself.
 *
 * Object streams (`/Type /ObjStm`) hold further objects in compressed form, so their
 * inflated contents are walked for nesting as well. Metadata streams are XML, and are
 * refused if they declare a document type, as every XML part is (SEC-05).
 *
 * What this does not do is decode every filter. LZW, run-length and the ASCII encodings
 * are counted at their stored size; their expansion ratios are bounded by their own
 * definitions, and the engine that reads the document runs under the sandbox's memory
 * limit (FR-227), which is the backstop for anything a scan at the door does not see.
 * A stream that fails to inflate is not refused here — damaged PDFs are common and the
 * engines repair many of them — but what came out before the damage still counts.
 */

import { inflateBounded } from './inflate.js';
import type { Budget, DecompressionLimits } from './limits.js';
import { featureRefusal, Refused } from './refusal.js';
import { declaresDocumentType } from './xml.js';

const LESS = 0x3c; // config-exempt: '<'
const GREATER = 0x3e; // config-exempt: '>'
const OPEN_BRACKET = 0x5b; // config-exempt: '['
const CLOSE_BRACKET = 0x5d; // config-exempt: ']'
const OPEN_PAREN = 0x28; // config-exempt: '('
const CLOSE_PAREN = 0x29; // config-exempt: ')'
const BACKSLASH = 0x5c; // config-exempt: '\'
const PERCENT = 0x25; // config-exempt: '%'
const CR = 0x0d; // config-exempt: carriage return
const LF = 0x0a; // config-exempt: line feed

const STREAM = Buffer.from('stream', 'latin1');
const END_STREAM = Buffer.from('endstream', 'latin1');

/** PDF whitespace and delimiters, which bound a keyword (ISO 32000-1, 7.2.2). */
const isBoundary = (byte: number | undefined): boolean =>
  byte === undefined || [0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20, 0x3e, 0x5d, 0x29].includes(byte);

interface Walk {
  /** Called at each `stream` keyword, with the dictionary that precedes it and where its data starts. */
  readonly onStream?: (dictionary: string, dataStart: number) => number;
}

/**
 * Walk PDF syntax, refusing nesting past the limit. Returns nothing; throws `Refused`.
 *
 * `onStream` is given the stream's dictionary and returns where to resume — after the
 * stream's data — so binary stream contents are never read as syntax.
 */
function walk(bytes: Buffer, limits: DecompressionLimits, format: 'pdf', visit: Walk): void {
  let depth = 0;
  let dictionaryStart = -1;
  let at = 0;
  const deeper = (): void => {
    depth += 1;
    if (depth > limits.maxPdfNesting) throw new Refused(featureRefusal(format, 'nesting-too-deep'));
  };
  while (at < bytes.length) {
    const byte = bytes[at];
    if (byte === PERCENT) {
      while (at < bytes.length && bytes[at] !== CR && bytes[at] !== LF) at += 1;
    } else if (byte === OPEN_PAREN) {
      // A literal string: balanced parentheses, with backslash escapes.
      let open = 1;
      at += 1;
      while (at < bytes.length && open > 0) {
        const inner = bytes[at];
        if (inner === BACKSLASH) at += 1;
        else if (inner === OPEN_PAREN) open += 1;
        else if (inner === CLOSE_PAREN) open -= 1;
        at += 1;
      }
      continue;
    } else if (byte === LESS && bytes[at + 1] === LESS) {
      if (depth === 0) dictionaryStart = at;
      deeper();
      at += 2;
      continue;
    } else if (byte === GREATER && bytes[at + 1] === GREATER) {
      depth = Math.max(0, depth - 1);
      at += 2;
      continue;
    } else if (byte === LESS) {
      // A hex string: skip to its end.
      while (at < bytes.length && bytes[at] !== GREATER) at += 1;
    } else if (byte === OPEN_BRACKET) {
      deeper();
    } else if (byte === CLOSE_BRACKET) {
      depth = Math.max(0, depth - 1);
    } else if (
      byte === STREAM[0] &&
      bytes.subarray(at, at + STREAM.length).equals(STREAM) &&
      isBoundary(bytes[at - 1]) &&
      (bytes[at + STREAM.length] === CR || bytes[at + STREAM.length] === LF) &&
      visit.onStream !== undefined
    ) {
      let dataStart = at + STREAM.length;
      if (bytes[dataStart] === CR) dataStart += 1;
      if (bytes[dataStart] === LF) dataStart += 1;
      const dictionary = dictionaryStart >= 0 ? bytes.subarray(dictionaryStart, at).toString('latin1') : '';
      at = visit.onStream(dictionary, dataStart);
      dictionaryStart = -1;
      depth = 0;
      continue;
    }
    at += 1;
  }
}

/** The leading run of `FlateDecode` filters a stream dictionary names. */
function leadingFlateFilters(dictionary: string): number {
  const match = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(dictionary);
  if (match === null) return 0;
  const filters = (match[1] ?? '').match(/\/[A-Za-z0-9]+/g) ?? [];
  let count = 0;
  for (const filter of filters) {
    if (filter !== '/FlateDecode' && filter !== '/Fl') break;
    count += 1;
  }
  return count;
}

const nameIn = (dictionary: string, key: string, value: string): boolean =>
  new RegExp(`/${key}\\s*/${value}\\b`).test(dictionary);

/** Inspect a PDF. Resolves when it passes; throws `Refused` when it does not. */
export async function inspectPdf(bytes: Buffer, limits: DecompressionLimits, budget: Budget): Promise<void> {
  const streams: { dictionary: string; data: Buffer }[] = [];
  walk(bytes, limits, 'pdf', {
    onStream: (dictionary, dataStart) => {
      const end = bytes.indexOf(END_STREAM, dataStart);
      const dataEnd = end < 0 ? bytes.length : end;
      streams.push({ dictionary, data: bytes.subarray(dataStart, dataEnd) });
      return end < 0 ? bytes.length : end + END_STREAM.length;
    },
  });

  for (const { dictionary, data } of streams) {
    const objectStream = nameIn(dictionary, 'Type', 'ObjStm');
    const metadata = nameIn(dictionary, 'Type', 'Metadata') || nameIn(dictionary, 'Subtype', 'XML');
    let content: Buffer = data;
    const flates = leadingFlateFilters(dictionary);
    if (flates === 0 && !budget.spend(data.length)) throw new Refused(featureRefusal('pdf', 'expands-beyond-limit'));
    for (let layer = 0; layer < flates; layer += 1) {
      const keepAll = objectStream || metadata || layer < flates - 1;
      const result = await inflateBounded(content, { raw: false, budget, keep: () => keepAll });
      if (result.status === 'over-budget') throw new Refused(featureRefusal('pdf', 'expands-beyond-limit'));
      if (result.kept === undefined) break;
      content = result.kept;
      if (result.status === 'malformed') break;
    }
    if (metadata && declaresDocumentType(content)) {
      throw new Refused(featureRefusal('pdf', 'document-type-declaration'));
    }
    if (objectStream) walk(content, limits, 'pdf', {});
  }
}
