/**
 * The fixtures are damaged in the ways they claim — D-13.
 *
 * Eleven suites assert that a tool refuses a damaged document and says which part of it is
 * damaged. Every one of those assertions is only as good as the fixture behind it, and for most
 * of this repository's life the truncation fixture was damaged *by coincidence*: it cut a fixed
 * fraction of the file, which landed inside the cross-reference stream for a document of one
 * length and in the body — where pdf-lib recovers and loads it without complaint — for a document
 * of another. Removing four metadata entries from the test documents shortened them by 142 bytes
 * and turned eleven damage tests into tests of a perfectly good file.
 *
 * They failed, loudly, which is the only reason that was found. This file is so that the next
 * such change fails here instead, in one place, with a message about the fixture rather than
 * eleven messages about tools.
 */

import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';

import { classifyDocumentFailure } from './errors.js';
import { emptyBytes, headerOnly, notAPdf, numberedPdf, truncatedPdf } from './fixtures.js';

/** How pdf-lib fails on these bytes, classified as a tool would classify it. */
async function refusalFor(bytes: Uint8Array): Promise<string | 'loaded'> {
  try {
    await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
    return 'loaded';
  } catch (thrown: unknown) {
    const error = classifyDocumentFailure(thrown, 'load');
    return error.kind === 'CorruptDocument' ? error.detail.stage : error.kind;
  }
}

describe('the truncated document', () => {
  // Both depths the suites use. 0.9 is "cut just short" — complete except for the tail of its
  // index — and with the cut measured against the cross-reference stream that now means
  // something, where a fraction of the whole file made it a different lottery at every size.
  it.each([0.1, 0.2, 0.4, 0.6, 0.8, 0.9])('is refused at %s of its index', async (kept) => {
    expect(await refusalFor(await truncatedPdf(kept))).toBe('cross-reference-table');
  });

  it('is shorter than the document it was cut from, but not empty', async () => {
    // Empty is what the arithmetic produces if pdf-lib ever stops writing `startxref`, and an
    // empty file is refused at the header — a different claim that would pass the suites above
    // for the wrong reason if the stage were not asserted.
    const cut = await truncatedPdf();
    expect(cut.length).toBeGreaterThan(100);
    expect(cut.length).toBeLessThan((await numberedPdf(3)).length + 200);
  });

  it('still begins with a PDF header', async () => {
    // The damage is in the index, not at the front: a tool must get past the format check and
    // fail on the structure, or the test is about something else entirely.
    expect(new TextDecoder().decode((await truncatedPdf()).slice(0, 5))).toBe('%PDF-');
  });
});

describe('the other damaged fixtures', () => {
  it.each([
    ['bytes that are not a PDF', () => Promise.resolve(notAPdf()), 'header'],
    ['an empty file', () => Promise.resolve(emptyBytes()), 'header'],
  ])('%s is refused at the %s', async (_name, make, stage) => {
    expect(await refusalFor(await make())).toBe(stage);
  });

  it('a header with nothing behind it loads, and fails later', async () => {
    // Deliberately not a load failure: it is the fixture for the page-tree phase, and a tool
    // meets it on `getPageCount` rather than on the bytes. If this ever starts failing at load,
    // every suite asserting `page-tree` for it is asserting the wrong phase.
    expect(await refusalFor(headerOnly())).toBe('loaded');
  });
});

describe('the undamaged fixtures', () => {
  it('a valid document loads', async () => {
    // Without this the file above proves only that pdf-lib rejects things.
    expect(await refusalFor(await numberedPdf(3))).toBe('loaded');
  });

  it('carries no metadata of its own', async () => {
    // What makes the generated stamp assertion in `testing/invariants.ts` mean anything: a
    // fixture with no information dictionary, so that anything in a tool's output arrived during
    // the run.
    const document = await PDFDocument.load(await numberedPdf(3), {
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    expect(document.getProducer()).toBeUndefined();
    expect(document.getCreator()).toBeUndefined();
    expect(document.getModificationDate()).toBeUndefined();
    expect(document.getCreationDate()).toBeUndefined();
  });
});
