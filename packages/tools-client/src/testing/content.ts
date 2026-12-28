/**
 * Reading back what a tool actually drew on a page — FR-108, FR-109, FR-110.
 *
 * The assertion the three stamping tools need and the one nothing else in the project could
 * make: pdf-lib writes documents and does not read them back as text, so a test that only
 * checked the page count would pass on a tool that drew nothing at all. What is asserted here
 * is that the stamp is **present and says what it should**.
 *
 * ## Why this is in `src/testing` and not beside the other fixtures
 *
 * Because it needs a decompressor. pdf-lib Flate-compresses the content streams it writes, so
 * the bytes on a stamped page begin `78 9c` and hold nothing readable — found by writing this
 * against the raw bytes first and getting three empty pages back from a document that
 * demonstrably had text on it. `fflate` is a devDependency of this package, and this directory
 * is where ESLint's `no-extraneous-dependencies` permits one: keeping it out would mean
 * declaring a decompressor as a runtime dependency of a package that ships to a browser, to
 * serve a function no shipped code calls.
 *
 * ## Both string forms, because pdf-lib writes the other one
 *
 * A PDF string operand is either a literal — `(Page 1 of 3)` — or a hexadecimal one —
 * `<506167652031206F662033>` — and the format treats them identically (ISO 32000-1, 7.3.4).
 * pdf-lib writes the hexadecimal form, which is how this function came to report three empty
 * pages for a document that demonstrably had text on it. Both are read, because a fixture
 * that only understands the form the library does not use is a fixture that always passes.
 *
 * ## It is not a text extractor
 *
 * It finds string operands in a content stream, which for a document *these tools wrote* are
 * the strings they drew. It does not map glyph codes back through a font's encoding, it
 * assumes the single-byte encoding a standard font uses, and it would report nonsense for a
 * real-world PDF. FR-123 is the requirement for extracting text and will need a real
 * implementation; this is a test instrument pointed at one corpus.
 *
 * ## Why the scanner is a loop and not a regular expression
 *
 * `(?:\\.|[^\\)])*` over a content stream is a nested quantifier, and on a stream that never
 * satisfies the rest of the pattern it backtracks exponentially. A fixture that can hang the
 * suite it serves is worse than no fixture, so this walks the string once with an index.
 *
 * Test-only. Nothing outside a `*.test.ts` imports this.
 */

import { unzlibSync } from 'fflate';
import { PDFArray, PDFDocument, PDFRawStream, PDFName } from 'pdf-lib';

/**
 * The literal strings drawn on each page, in page order.
 *
 * One array per page, so a test can assert that page 3 was stamped and page 4 was not — which
 * is the whole of "selected pages only" and is not checkable any other way.
 */
export async function pageTextsOf(bytes: Uint8Array): Promise<string[][]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });

  return document.getPages().map((page) => {
    const contents = page.node.Contents();
    if (contents === undefined) return [];

    // One stream, or an array of them. A page these tools stamped has its original content
    // and an appended stream, so the array case is the normal one.
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((reference) => document.context.lookup(reference))
        : [document.context.lookup(contents)];

    const found: string[] = [];
    for (const stream of streams) {
      if (!(stream instanceof PDFRawStream)) continue;
      found.push(...stringOperandsIn(decodedStream(stream)));
    }
    return found;
  });
}

/** Every string drawn anywhere in the document, flattened. */
export async function allTextOf(bytes: Uint8Array): Promise<string[]> {
  return (await pageTextsOf(bytes)).flat();
}

/**
 * Each page's content streams, decoded and joined, in page order — FR-118.
 *
 * For an assertion about *where* something was drawn rather than what it said: an image has no
 * text to find, and the evidence that a signature sits inside a signature box is the matrix the
 * page sets before it draws the image.
 */
export async function pageOperatorsOf(bytes: Uint8Array): Promise<string[]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  return document.getPages().map((page) => {
    const contents = page.node.Contents();
    if (contents === undefined) return '';
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((reference) => document.context.lookup(reference))
        : [document.context.lookup(contents)];
    return streams
      .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
      .map((stream) => decodedStream(stream))
      .join('\n');
  });
}

/**
 * One content stream as text.
 *
 * The filter is read rather than guessed at, and an unfiltered stream is passed through —
 * pdf-lib writes both, depending on how the stream reached the document, and a reader that
 * assumed compression would return nothing for half of them.
 */
function decodedStream(stream: PDFRawStream): string {
  const filter = stream.dict.get(PDFName.of('Filter'));
  const compressed = filter !== undefined && String(filter).includes('FlateDecode');
  const raw = compressed ? unzlibSync(stream.contents) : stream.contents;
  return decodeWinAnsi(raw);
}

/**
 * Bytes as WinAnsi, which is what pdf-lib encodes a standard font's text in.
 *
 * `TextDecoder` knows it as `windows-1252`. **Not `latin1`**, which is the near-miss that
 * cost an afternoon: the two agree below 0x80 and disagree exactly where typography lives —
 * an em dash is 0x97 in WinAnsi and a control character in Latin-1 — so a footer reading
 * "1 \u2014 2026-12-28" came back as "1 \u0097 2026-12-28" and the assertion about it looked
 * like a bug in the tool. Not UTF-8 either, which would mangle the bytes outright.
 *
 * Used by both paths. The hexadecimal form rebuilds bytes of its own and decoding those with
 * `String.fromCharCode` would reintroduce Latin-1 one layer down, where it is harder to see.
 */
function decodeWinAnsi(bytes: Uint8Array): string {
  return new TextDecoder('windows-1252').decode(bytes);
}

/**
 * Every string operand in a content stream, in order, in either form.
 *
 * One pass, one index. Handles the backslash escapes a literal string may carry and the
 * balanced inner parentheses the format permits unescaped (ISO 32000-1, 7.3.4.2), and the
 * hexadecimal form pdf-lib actually writes.
 *
 * `<<` is a dictionary and not a hex string, so it is stepped over: a content stream carries
 * marked-content property dictionaries, and reading one as text would put `/Type/Page` in the
 * middle of an assertion about a footer.
 */
function stringOperandsIn(stream: string): string[] {
  const found: string[] = [];
  let index = 0;

  while (index < stream.length) {
    const character = stream[index];

    if (character === '(') {
      const [value, next] = readLiteral(stream, index + 1);
      found.push(value);
      index = next;
      continue;
    }

    if (character === '<' && stream[index + 1] === '<') {
      index += 2;
      continue;
    }

    if (character === '<') {
      const [value, next] = readHexadecimal(stream, index + 1);
      found.push(value);
      index = next;
      continue;
    }

    index += 1;
  }

  return found;
}

/** A `( ... )` literal, from just past its opening parenthesis. */
function readLiteral(stream: string, start: number): [string, number] {
  let index = start;
  let depth = 1;
  let value = '';

  while (index < stream.length) {
    const character = stream[index];
    if (character === '\\') {
      value += unescapePdfCharacter(stream[index + 1] ?? '');
      index += 2;
      continue;
    }
    if (character === '(') depth += 1;
    if (character === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
    value += character;
    index += 1;
  }

  return [value, index + 1];
}

/**
 * A `< ... >` hexadecimal string, from just past its opening angle bracket.
 *
 * An odd number of digits is padded with a trailing zero, which the format requires
 * (ISO 32000-1, 7.3.4.3) and which a hand-written stream can easily produce.
 */
function readHexadecimal(stream: string, start: number): [string, number] {
  let index = start;
  let digits = '';

  while (index < stream.length && stream[index] !== '>') {
    const character = stream[index] ?? '';
    if (/[0-9A-Fa-f]/.test(character)) digits += character;
    index += 1;
  }

  const padded = digits.length % 2 === 0 ? digits : `${digits}0`;
  const bytes = new Uint8Array(padded.length / 2);
  for (let at = 0; at < bytes.length; at += 1) {
    bytes[at] = Number.parseInt(padded.slice(at * 2, at * 2 + 2), 16);
  }

  return [decodeWinAnsi(bytes), index + 1];
}

/** One escape from a PDF literal string (ISO 32000-1, 7.3.4.2). */
function unescapePdfCharacter(character: string): string {
  const escapes: Readonly<Record<string, string>> = {
    n: '\n',
    r: '\r',
    t: '\t',
    b: '\b',
    f: '\f',
  };
  return escapes[character] ?? character;
}
