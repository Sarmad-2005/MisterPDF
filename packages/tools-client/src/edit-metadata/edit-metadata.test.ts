/**
 * Edit metadata — FR-121.
 *
 * Two halves with different failure modes. Writing is easy to get right and easy to test: set a
 * title, reopen, read it back. Stripping is the half that silently half-works — pdf-lib stamps
 * its own `/Producer` at load time, modern producers write every fact twice, and a strip that
 * cleared only the dictionary would pass any test that asked pdf-lib what the title was while
 * leaving the author's name in the file for anything that reads XMP. So most of this is about
 * what is *absent* from the output, asserted against reloaded bytes and against the raw file.
 */

import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { ToolErrorException, type ToolError, type ToolOutput } from '@misterpdf/core';

import { headerOnly, notAPdf, numberedPdf, onePagePdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { editMetadata, type EditMetadataOptions } from './edit-metadata.js';
import { readDocumentMetadata } from './read.js';
import {
  hasXmpMetadata,
  infoKeys,
  readMetadata,
  NO_METADATA,
  type DocumentMetadata,
} from './metadata.js';

/** The four fields, filled in, for a test that does not care which is which. */
const FILLED: DocumentMetadata = Object.freeze({
  title: 'the quarterly numbers',
  author: 'a person',
  subject: 'what this is about',
  keywords: 'one, two words, three',
});

/** Run the tool. */
async function edit(
  bytes: Uint8Array,
  options: EditMetadataOptions,
  name = 'report.pdf',
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return editMetadata.run(inputOf([document_(bytes, name)]), options, ctx);
}

/** Run and return the error it refused with, or `undefined` if it did not refuse. */
async function refusal(
  bytes: Uint8Array,
  options: EditMetadataOptions = { action: 'strip' },
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext();
  const thrown = await editMetadata
    .run(inputOf([document_(bytes, 'report.pdf')]), options, ctx)
    .then(() => undefined)
    .catch((error: unknown) => error);
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

/** The output bytes, or a failed assertion rather than a type error. */
function bytesOf(output: ToolOutput): Uint8Array {
  const bytes = output.documents[0]?.bytes;
  if (bytes === undefined) expect.unreachable('the tool produced no document');
  return bytes;
}

/** Reopen the result without letting pdf-lib stamp anything onto it. */
async function reopen(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
}

/** A document with every `/Info` field pdf-lib will write, plus an XMP packet. */
async function documented(withXmp = true): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage([200, 200]);
  document.setTitle('the original title');
  document.setAuthor('the original author');
  document.setSubject('the original subject');
  document.setKeywords(['alpha', 'beta']);
  document.setCreator('the producing software');

  if (withXmp) {
    const packet = document.context.stream(
      '<x:xmpmeta><dc:creator>the original author</dc:creator></x:xmpmeta>',
      { Type: 'Metadata', Subtype: 'XML' },
    );
    document.catalog.set(PDFName.of('Metadata'), document.context.register(packet));
  }

  return document.save();
}

describe('writing the four fields', () => {
  it('writes all four and reads them back', async () => {
    const after = await reopen(bytesOf(await edit(await onePagePdf(), { action: 'write', metadata: FILLED })));
    expect(readMetadata(after)).toEqual(FILLED);
  });

  it('writes a field that is not ASCII', async () => {
    // `PDFHexString.fromText` is UTF-16BE with a byte-order mark. A literal string would mangle
    // this, and UI-11 is the product's position against exactly that.
    const metadata: DocumentMetadata = { ...NO_METADATA, title: '\u0631\u067E\u0648\u0631\u0679 \u2014 \u00e9\u00e8' };
    const after = await reopen(bytesOf(await edit(await onePagePdf(), { action: 'write', metadata })));
    expect(readMetadata(after).title).toBe(metadata.title);
  });

  it('keeps the keywords exactly as they were typed', async () => {
    // pdf-lib's own `setKeywords` takes an array and joins with spaces, so a round trip through
    // it turns "one, two" into "one, two" only by luck and "a b, c" into something else.
    const metadata: DocumentMetadata = { ...NO_METADATA, keywords: 'two words, and;another' };
    const after = await reopen(bytesOf(await edit(await onePagePdf(), { action: 'write', metadata })));
    expect(readMetadata(after).keywords).toBe('two words, and;another');
  });

  it('removes a field that was cleared rather than writing an empty one', async () => {
    // `/Title ()` is not the same as no `/Title`: a reader shows an empty caption instead of
    // falling back to the file name, which is what the user expects clearing a box to do.
    const metadata: DocumentMetadata = { ...FILLED, author: '' };
    const after = await reopen(bytesOf(await edit(await documented(), { action: 'write', metadata })));

    expect(infoKeys(after)).not.toContain('/Author');
    expect(readMetadata(after).author).toBe('');
    expect(readMetadata(after).title).toBe(FILLED.title);
  });

  it('leaves the producing software and the dates alone', async () => {
    // Writing four fields is writing four fields. The dates in particular are the part of a
    // document people rely on being automatic.
    const before = await reopen(await documented());
    const after = await reopen(bytesOf(await edit(await documented(), { action: 'write', metadata: FILLED })));

    expect(infoKeys(after)).toContain('/Creator');
    expect(after.getCreator()).toBe(before.getCreator());
    expect(infoKeys(after)).toContain('/CreationDate');
  });

  it('leaves the producing software and the modification date exactly as it found them', async () => {
    // The reason this tool loads with `updateMetadata: false`. With it on, pdf-lib rewrites
    // `/Producer` and `/ModDate` at load time, so every output would report pdf-lib and the
    // moment the user pressed the button, whatever they had asked for. The fixture is given a
    // producer and a date of its own, because every fixture in this repository is written by
    // pdf-lib and would otherwise agree with the stamp by accident.
    const original = await reopen(await documented());
    original.setProducer('another program');
    original.setModificationDate(new Date('2001-02-03T04:05:06Z'));

    const after = await reopen(
      bytesOf(await edit(await original.save(), { action: 'write', metadata: FILLED })),
    );

    expect(after.getProducer()).toBe('another program');
    expect(after.getModificationDate()?.toISOString()).toBe('2001-02-03T04:05:06.000Z');
  });

  it('adds an information dictionary to a document that had none', async () => {
    // Every fixture here is produced by pdf-lib, which writes an information dictionary at
    // creation, so the document with none has to be made by taking it away.
    const plain = await reopen(await onePagePdf());
    delete plain.context.trailerInfo.Info;
    const withoutInfo = await plain.save();
    expect(infoKeys(await reopen(withoutInfo))).toEqual([]);

    const after = await reopen(
      bytesOf(await edit(withoutInfo, { action: 'write', metadata: FILLED })),
    );
    expect(infoKeys(after)).toContain('/Title');
    expect(readMetadata(after)).toEqual(FILLED);
  });
});

describe('removing all of it', () => {
  it('removes every field, including the ones with no box', async () => {
    const after = await reopen(bytesOf(await edit(await documented(), { action: 'strip' })));

    expect(readMetadata(after)).toEqual(NO_METADATA);
    for (const key of ['/Title', '/Author', '/Subject', '/Keywords', '/Creator', '/Producer', '/CreationDate', '/ModDate']) {
      expect(infoKeys(after), key).not.toContain(key);
    }
  });

  it('removes the XMP packet, which is the half most tools leave behind', async () => {
    // The disclosure this function exists to prevent. XMP carries the same facts as `/Info` and
    // is read by every search indexer; a strip that cleared only the dictionary would look
    // complete in a properties dialogue and leave the author's name in the file.
    const output = bytesOf(await edit(await documented(), { action: 'strip' }));
    const after = await reopen(output);

    expect(hasXmpMetadata(after)).toBe(false);
    expect(new TextDecoder().decode(output)).not.toContain('the original author');
    expect(new TextDecoder().decode(output)).not.toContain('xmpmeta');
  });

  it('removes a packet attached to a page rather than to the catalogue', async () => {
    const document = await reopen(await onePagePdf());
    const packet = document.context.stream('<x:xmpmeta/>', { Type: 'Metadata', Subtype: 'XML' });
    document.getPage(0).node.set(PDFName.of('Metadata'), document.context.register(packet));

    const after = await reopen(bytesOf(await edit(await document.save(), { action: 'strip' })));
    expect(hasXmpMetadata(after)).toBe(false);
  });

  it('succeeds on a document that had no metadata at all', async () => {
    const plain = await reopen(await onePagePdf());
    delete plain.context.trailerInfo.Info;

    const after = await reopen(bytesOf(await edit(await plain.save(), { action: 'strip' })));
    expect(readMetadata(after)).toEqual(NO_METADATA);
    // And does not acquire an empty information dictionary on the way through.
    expect(infoKeys(after)).toEqual([]);
  });

  it('does not touch the pages', async () => {
    const after = await reopen(bytesOf(await edit(await numberedPdf(4), { action: 'strip' })));
    expect(after.getPageCount()).toBe(4);
  });
});

describe('reading', () => {
  it('reports what the document says', async () => {
    expect(await readDocumentMetadata(await documented())).toEqual({
      title: 'the original title',
      author: 'the original author',
      subject: 'the original subject',
      keywords: 'alpha beta',
    });
  });

  it('reports empty fields for a document with no metadata', async () => {
    expect(await readDocumentMetadata(await onePagePdf())).toEqual(NO_METADATA);
  });

  it('reads a value written as a literal string rather than as hex', async () => {
    // Producers write either. A reader that handled only the hex form would show an empty title
    // for a document that plainly has one, and the user would then save that emptiness back.
    const document = await reopen(await onePagePdf());
    const info = document.context.obj({});
    info.set(PDFName.of('Title'), PDFString.of('a literal title'));
    document.context.trailerInfo.Info = document.context.register(info);

    expect((await readDocumentMetadata(await document.save())).title).toBe('a literal title');
  });

  it('refuses a damaged document with a kind from the taxonomy', async () => {
    // So the interface can say what is wrong at the moment the file is chosen, rather than
    // showing empty boxes above a button that will refuse.
    const thrown = await readDocumentMetadata(notAPdf()).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(ToolErrorException);
    expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe(
      'CorruptDocument',
    );
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(readDocumentMetadata(await onePagePdf(), controller.signal)).rejects.toThrow();
  });

  it('does not change the document it read', async () => {
    // "Read" has to mean read. pdf-lib's stamping happens at load, so a reader that left it on
    // would report a `/Producer` the document does not have.
    const original = await documented();
    const before = new TextDecoder().decode(original);
    await readDocumentMetadata(original);
    expect(new TextDecoder().decode(original)).toBe(before);
  });
});

describe('refusals', () => {
  it.each([
    ['not a pdf at all', () => Promise.resolve(notAPdf()), 'header'],
    ['a header and nothing else', () => Promise.resolve(headerOnly()), 'page-tree'],
    ['a truncated document', () => truncatedPdf(), 'cross-reference-table'],
  ])('refuses %s', async (_name, make, stage) => {
    const error = await refusal(await make());
    expect(error?.kind).toBe('CorruptDocument');
    expect(error?.kind === 'CorruptDocument' ? error.detail.stage : undefined).toBe(stage);
  });

  it('refuses a set that is not one document', async () => {
    const { ctx } = recordingContext();
    const thrown = await editMetadata
      .run(inputOf([]), { action: 'strip' }, ctx)
      .then(() => undefined)
      .catch((error: unknown) => error);
    expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe(
      'InvalidInput',
    );
  });

  it('refuses something that is not a PDF by format', async () => {
    const { ctx } = recordingContext();
    const thrown = await editMetadata
      .run(inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]), { action: 'strip' }, ctx)
      .then(() => undefined)
      .catch((error: unknown) => error);
    expect(thrown instanceof ToolErrorException ? thrown.error.kind : undefined).toBe(
      'UnsupportedFormat',
    );
  });
});

describe('the run itself', () => {
  it('reports progress through to assembly', async () => {
    const { ctx, progress } = recordingContext();
    await editMetadata.run(
      inputOf([document_(await onePagePdf(), 'report.pdf')]),
      { action: 'write', metadata: FILLED },
      ctx,
    );
    expect(progress.map((event) => event.stage)).toContain('process');
    expect(progress.map((event) => event.stage)).toContain('assemble');
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const { ctx } = recordingContext(controller.signal);
    controller.abort();
    await expect(
      editMetadata.run(
        inputOf([document_(await onePagePdf(), 'report.pdf')]),
        { action: 'strip' },
        ctx,
      ),
    ).rejects.toThrow();
  });

  it('names the output after what was done to it', async () => {
    // Two suffixes, because the two actions produce documents a user keeps for different reasons
    // and may well produce both from the same original.
    const written = await edit(await onePagePdf(), { action: 'write', metadata: FILLED }, 'q3 report.pdf');
    expect(written.documents[0]?.suggestedName).toBe('q3 report-metadata.pdf');

    const stripped = await edit(await onePagePdf(), { action: 'strip' }, 'q3 report.pdf');
    expect(stripped.documents[0]?.suggestedName).toBe('q3 report-stripped.pdf');
  });
});

describeToolInvariants({
  directory: 'edit-metadata',
  run: async () => edit(await documented(), { action: 'strip' }),
  refuse: () => refusal(notAPdf()),
});
