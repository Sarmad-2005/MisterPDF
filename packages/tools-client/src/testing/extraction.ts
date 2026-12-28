/**
 * Every way a redacted string could still be found in a file — FR-122.
 *
 * The acceptance criterion for Redact is that the redacted text is absent from the output, and
 * "absent" is only as strong as the search that failed to find it. `content.ts` reads string
 * operands out of page content streams, which is the right tool for asserting what a stamping
 * tool *drew* and the wrong one for asserting what a redaction tool *removed*: it does not look
 * at annotations, form values, the structure tree, orphaned objects or font encodings.
 *
 * So the search here is deliberately three searches, from the reader's side inwards:
 *
 *   1. **Text extraction**, by pdf.js — the same library behind Firefox's viewer and a large
 *      share of the web's copy-paste. This is what a user selecting text, or a script running
 *      a text extractor, would get.
 *   2. **Every string object in the file**, literal and hex, at any depth, in any object —
 *      reachable or not. Form values, annotation contents, `/ActualText`, bookmark titles.
 *   3. **Every stream, decompressed**, searched for the text as it would be written in a
 *      content stream: as literal bytes, and as the hex pdf-lib and many producers use.
 *
 * Any one of them finding the string is a failed redaction.
 */

import { unzlibSync } from 'fflate';
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
} from 'pdf-lib';

/** The text pdf.js extracts, one string per page. */
export async function extractedTextOf(bytes: Uint8Array): Promise<string[]> {
  // The test alias in `vitest.config.ts` resolves this to pdf.js's legacy build.
  const pdfjs = await import('pdfjs-dist');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  try {
    const opened = await task.promise;
    const pages: string[] = [];
    for (let number = 1; number <= opened.numPages; number += 1) {
      const page = await opened.getPage(number);
      const content = await page.getTextContent();
      pages.push(
        content.items.map((item) => ('str' in item ? item.str : '')).join(' '),
      );
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/** Every string object in the file, decoded, wherever it sits. */
export async function stringObjectsOf(bytes: Uint8Array): Promise<string[]> {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const found: string[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 64) return;
    if (value instanceof PDFString || value instanceof PDFHexString) {
      found.push(value.decodeText());
    } else if (value !== null && typeof value === 'object' && 'asArray' in value) {
      for (const item of (value as { asArray(): unknown[] }).asArray()) visit(item, depth + 1);
    } else if (value !== null && typeof value === 'object' && 'entries' in value && 'lookup' in value) {
      for (const [, item] of (value as { entries(): [unknown, unknown][] }).entries()) visit(item, depth + 1);
    } else if (value instanceof PDFRawStream) {
      visit(value.dict, depth + 1);
    }
  };
  for (const [, object] of document.context.enumerateIndirectObjects()) visit(object, 0);
  return found;
}

/** Every stream in the file, decompressed where it is Flate, as Latin-1 text. */
export async function decodedStreamsOf(bytes: Uint8Array): Promise<string[]> {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const found: string[] = [];
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const filter = object.dict.lookup(PDFName.of('Filter'));
    let content = object.contents;
    if (filter === PDFName.of('FlateDecode')) {
      try {
        content = unzlibSync(object.contents);
      } catch {
        // Not every stream labelled Flate inflates cleanly; searching its raw bytes is still a
        // search, and a stream that cannot be decoded cannot be read by an extractor either.
      }
    }
    found.push(Buffer.from(content).toString('latin1'));
  }
  return found;
}

/** The forms a string takes inside a content stream. */
function encodingsOf(needle: string): string[] {
  const hex = Buffer.from(needle, 'latin1').toString('hex');
  return [needle, hex, hex.toUpperCase()];
}

/**
 * Where, if anywhere, `needle` survives in `bytes`. An empty list is the only passing answer.
 *
 * Returns the places rather than a boolean so a failing test says which search found it.
 */
export async function whereFound(bytes: Uint8Array, needle: string): Promise<string[]> {
  const places: string[] = [];

  const extracted = await extractedTextOf(bytes);
  extracted.forEach((text, index) => {
    if (text.replace(/\s+/g, '').includes(needle.replace(/\s+/g, ''))) {
      places.push(`text extraction, page ${String(index + 1)}`);
    }
  });

  if ((await stringObjectsOf(bytes)).some((text) => text.includes(needle))) {
    places.push('a string object');
  }

  const forms = encodingsOf(needle);
  if ((await decodedStreamsOf(bytes)).some((text) => forms.some((form) => text.includes(form)))) {
    places.push('a decompressed stream');
  }

  if (forms.some((form) => Buffer.from(bytes).toString('latin1').includes(form))) {
    places.push('the raw file bytes');
  }

  return places;
}
