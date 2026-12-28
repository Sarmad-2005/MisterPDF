/**
 * Lossless savings in the document's structure — FR-115.
 *
 * What a text-only document has to give, without an engine that can subset fonts or rewrite
 * content streams (CON-03):
 *
 *   - **Uncompressed streams are compressed.** Some producers write content streams, fonts and
 *     raw images as plain bytes. Flate is lossless and every reader decodes it.
 *   - **Unreachable objects are dropped** (`pdf-lib/sweep.ts`): superseded revisions and
 *     orphaned resources, written out by every previous edit and drawn by nothing.
 *   - **Objects are packed into object streams** by `saveDocument`, which compresses the
 *     dictionaries themselves.
 *
 * None of it changes what any reader shows. The XMP metadata stream is left uncompressed,
 * because the convention — and PDF/A — is that metadata stays readable without a PDF parser,
 * and FR-800 is about leaving it as it was.
 *
 * > FR-115, FR-800, CON-03
 */

import { PDFName, PDFRawStream, type PDFDocument } from 'pdf-lib';

const FILTER = PDFName.of('Filter');
const LENGTH = PDFName.of('Length');
const TYPE = PDFName.of('Type');
const METADATA = PDFName.of('Metadata');

/** Streams this short do not compress usefully; Flate's own header would eat the saving. */
const MIN_STREAM_BYTES = 256; // config-exempt: below the size Flate can save anything

/** Flate-compress every unfiltered stream that gets smaller. Returns how many were. */
export function compressPlainStreams(document: PDFDocument): number {
  let compressed = 0;
  for (const [ref, object] of document.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    if (object.dict.has(FILTER)) continue;
    if (object.dict.lookup(TYPE) === METADATA) continue;
    if (object.contents.length < MIN_STREAM_BYTES) continue;

    const deflated = document.context.flateStream(object.contents);
    if (deflated.contents.length >= object.contents.length) continue;
    for (const [key, value] of object.dict.entries()) {
      if (key !== LENGTH && key !== FILTER) deflated.dict.set(key, value);
    }
    document.context.assign(ref, deflated);
    compressed += 1;
  }
  return compressed;
}
