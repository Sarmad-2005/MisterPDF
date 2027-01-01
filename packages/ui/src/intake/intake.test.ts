/**
 * What intake accepts, what it refuses, and — the part that is easy to get wrong and
 * impossible to see — in what order it decides.
 *
 * The ordering assertions are the ones worth having. Every check here is cheap only because
 * it runs before a more expensive one, and nothing about the code's appearance would change
 * if two of them were swapped: an oversized file would still be refused, having first been
 * read entirely into the memory the limit exists to protect.
 */

import { describe, expect, it } from 'vitest';
import { en, findTool, renderString, TOOL_REGISTRY, type FormatId, type MaximumDocuments } from '@misterpdf/core';

import { acceptFiles, acceptForUpload } from './accept.js';
import { readDocuments } from './read.js';
import { intakeWordsFor } from './words.js';
import { SNIFF_BYTES, sniffFormat } from './sniff.js';
import {
  checkFileSize,
  checkFormat,
  checkSelectionCount,
  checkTotalSize,
  type IntakeLimits,
} from './validate.js';
import type { IntakeOptions } from './accept.js';

const LIMITS: IntakeLimits = { maxFileBytes: 1_000, maxTotalBytes: 2_500 };
const PDF_ONLY: readonly FormatId[] = ['pdf'];

/**
 * The options a merge-shaped route hands intake: PDF only, nothing selected yet, and no
 * ceiling on how many files (D-6). Spread and overridden where a case needs something else,
 * so that a new option added to `IntakeOptions` is one edit here rather than twelve.
 */
const BASE: IntakeOptions = {
  acceptedFormats: PDF_ONLY,
  limits: LIMITS,
  selectedBytes: 0,
  maximumDocuments: 'unbounded',
  selectedCount: 0,
};

/** Bytes beginning with a PDF header, padded to a size. */
function pdfBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode('%PDF-1.7'), 0);
  return bytes;
}

/**
 * A file that records what was read from it.
 *
 * Structural, matching what `acceptFiles` asks for rather than the DOM's `File`, which is
 * what makes the ordering observable: `fullReads` counting zero is the assertion that an
 * oversized file was never loaded.
 */
function fakeFile(name: string, bytes: Uint8Array, declaredSize = bytes.length) {
  const reads: string[] = [];
  return {
    reads,
    file: {
      name,
      size: declaredSize,
      slice: (start: number, end: number) => ({
        arrayBuffer: async (): Promise<ArrayBuffer> => {
          reads.push(`head:${start}-${end}`);
          const slice = bytes.slice(start, end);
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
        },
      }),
      arrayBuffer: async (): Promise<ArrayBuffer> => {
        reads.push('full');
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      },
    },
  };
}

describe('sniffing a file', () => {
  it('recognises a PDF', () => {
    expect(sniffFormat(new TextEncoder().encode('%PDF-1.7\n...'))).toBe('pdf');
  });

  it('recognises a PDF whose header is not quite at the start', () => {
    // Readers tolerate junk before the header, and a file every other reader opens should
    // not be refused here.
    const bytes = new Uint8Array(200);
    bytes.set(new TextEncoder().encode('%PDF-1.4'), 40);
    expect(sniffFormat(bytes)).toBe('pdf');
  });

  it('does not go looking past the tolerance', () => {
    // A PDF header a kilobyte in is not a PDF with a prefix, it is something else that
    // happens to contain the bytes — a mail archive, say, with a PDF attached.
    const bytes = new Uint8Array(SNIFF_BYTES + 100);
    bytes.set(new TextEncoder().encode('%PDF-1.4'), SNIFF_BYTES + 10);
    expect(sniffFormat(bytes)).toBe('unknown');
  });

  it.each([
    ['png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])],
    ['jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])],
  ])('recognises a %s, which is what people drag in by mistake', (format, bytes) => {
    expect(sniffFormat(bytes)).toBe(format);
  });

  it('does not treat a PDF containing a JPEG as a JPEG', () => {
    // The image signatures are checked at offset zero only, for exactly this reason.
    const bytes = new Uint8Array(300);
    bytes.set(new TextEncoder().encode('%PDF-1.7'), 0);
    bytes.set([0xff, 0xd8, 0xff], 120);
    expect(sniffFormat(bytes)).toBe('pdf');
  });

  it.each([
    ['nothing at all', new Uint8Array(0)],
    ['fewer bytes than a signature', new Uint8Array([0x25, 0x50])],
    ['a Word document, which is a ZIP', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0])],
    ['plain text', new TextEncoder().encode('Dear Sir or Madam,')],
  ])('answers unknown for %s', (_label, bytes) => {
    // A Word document is reported as unknown rather than as a ZIP. "This tool can't work
    // with ZIP archive files" is technically true about a .docx and no help at all.
    expect(sniffFormat(bytes)).toBe('unknown');
  });
});

describe('the individual checks', () => {
  it('passes a file at the limit and refuses one over it', () => {
    expect(checkFileSize(1_000, LIMITS)).toBeUndefined();
    expect(checkFileSize(1_001, LIMITS)?.kind).toBe('FileTooLarge');
  });

  it('carries both figures, because the message states the limit', () => {
    expect(checkFileSize(4_000, LIMITS)?.detail).toEqual({ limitBytes: 1_000, actualBytes: 4_000 });
  });

  it('refuses a selection that is too large as a set', () => {
    expect(checkTotalSize(2_500, LIMITS)).toBeUndefined();
    expect(checkTotalSize(2_501, LIMITS)?.detail).toEqual({ limitBytes: 2_500, actualBytes: 2_501 });
  });

  it('refuses a format the route does not take', () => {
    expect(checkFormat('pdf', PDF_ONLY)).toBeUndefined();
    expect(checkFormat('png', PDF_ONLY)?.detail).toEqual({ detected: 'png', accepted: ['pdf'] });
  });

  it('refuses the file that would exceed the route\'s maximum, and only that one', () => {
    // D-6. `'unbounded'` is a real answer and not a missing one, so it is asserted as hard as
    // the number is: merge has no ceiling on the count, and a check that quietly treated the
    // sentinel as zero would refuse every file on the busiest route in the product.
    expect(checkSelectionCount(1, 1)).toBeUndefined();
    expect(checkSelectionCount(2, 1)?.kind).toBe('InvalidInput');
    expect(checkSelectionCount(2, 1)?.detail).toEqual({ expectation: 'file-selection' });
    expect(checkSelectionCount(41, 'unbounded')).toBeUndefined();
  });

  it('refuses a file it could not identify', () => {
    expect(checkFormat('unknown', PDF_ONLY)?.detail).toEqual({ detected: 'unknown', accepted: ['pdf'] });
  });
});

describe('accepting a drop', () => {
  it('accepts the files it can and reports the rest', async () => {
    // Partial acceptance. Refusing the set would make the user find the bad file themselves
    // and drop the other three again.
    const good1 = fakeFile('a.pdf', pdfBytes(100));
    const photo = fakeFile('holiday.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0, 0]));
    const good2 = fakeFile('b.pdf', pdfBytes(120));

    const outcome = await acceptFiles([good1.file, photo.file, good2.file], BASE);

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf', 'b.pdf']);
    expect(outcome.rejected).toHaveLength(1);
    expect(outcome.rejected[0]?.name).toBe('holiday.jpg');
    expect(outcome.rejected[0]?.error.kind).toBe('UnsupportedFormat');
  });

  it('gives a tool the format it established, not the first one the route accepts', async () => {
    const file = fakeFile('a.pdf', pdfBytes(100));
    const outcome = await acceptFiles([file.file], { ...BASE, acceptedFormats: ['pdf'] });
    expect(outcome.accepted[0]?.format).toBe('pdf');
  });

  it('does not read the contents of a file it accepts', async () => {
    // The bytes are read when a run starts, not when a file is dropped. Transferring them
    // to the worker detaches them, so a selection that held its own contents would be
    // emptied by a merge that failed — and holding every document from the drop until the
    // user presses start spends the HW-02 budget on waiting.
    const good = fakeFile('a.pdf', pdfBytes(100));

    await acceptFiles([good.file], BASE);

    expect(good.reads).toEqual([`head:0-${SNIFF_BYTES}`]);
  });

  // The ordering assertions.
  it('never reads an oversized file', async () => {
    const huge = fakeFile('huge.pdf', pdfBytes(10), 50_000);

    const outcome = await acceptFiles([huge.file], BASE);

    expect(outcome.rejected[0]?.error.kind).toBe('FileTooLarge');
    // Not even the first kilobyte. Loading 600MB to discover it exceeds a 50MB limit is how
    // a tab gets killed by the check meant to protect it.
    expect(huge.reads).toEqual([]);
  });

  it('reads only the head of a file it is about to refuse for its format', async () => {
    const photo = fakeFile('holiday.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    await acceptFiles([photo.file], BASE);

    expect(photo.reads).toEqual([`head:0-${SNIFF_BYTES}`]);
  });



  it('does not let a refused file count toward the total', async () => {
    // A wrong file should not push a right one over the limit, which is why the format check
    // runs before the running total rather than after it.
    //
    // A tighter combined limit than the rest of this file uses, so that the two sizes only
    // fit if the refused one is not counted: 900 alone passes a 1,500-byte total, 900 + 900
    // does not. Both files are under the per-file limit, so neither is refused for its size
    // — which an earlier version of this fixture got wrong, and passed for the wrong reason.
    const tightTotal: IntakeLimits = { maxFileBytes: 1_000, maxTotalBytes: 1_500 };
    const photo = fakeFile('photo.jpg', new Uint8Array([0xff, 0xd8, 0xff]), 900);
    const good = fakeFile('a.pdf', pdfBytes(900));

    const outcome = await acceptFiles([photo.file, good.file], { ...BASE, limits: tightTotal });

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf']);
    expect(outcome.rejected.map((rejection) => rejection.error.kind)).toEqual(['UnsupportedFormat']);
  });

  it('measures the total against what is already selected', async () => {
    const good = fakeFile('a.pdf', pdfBytes(900));

    const outcome = await acceptFiles([good.file], { ...BASE, selectedBytes: 2_000 });

    expect(outcome.accepted).toHaveLength(0);
    expect(outcome.rejected[0]?.error.detail).toEqual({ limitBytes: 2_500, actualBytes: 2_900 });
  });

  it('refuses the files that overflow and keeps the ones before them', async () => {
    const files = [
      fakeFile('a.pdf', pdfBytes(900)),
      fakeFile('b.pdf', pdfBytes(900)),
      fakeFile('c.pdf', pdfBytes(900)),
    ];

    const outcome = await acceptFiles(
      files.map((entry) => entry.file),
      BASE,
    );

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf', 'b.pdf']);
    expect(outcome.rejected.map((rejection) => rejection.name)).toEqual(['c.pdf']);
  });

  /**
   * D-6, the failure the registry's `maximumDocuments` closes.
   *
   * Before the bound was declared, `/split-pdf` accepted a drop of three files and the island
   * kept the first — four lines of code, no message, and the user looking at a page working on
   * one of three documents they chose with no indication of which. The count is now intake's
   * decision, so the extras come back as rejections the interface already knows how to show.
   */
  it('refuses the documents a single-document route cannot take', async () => {
    const files = [
      fakeFile('a.pdf', pdfBytes(100)),
      fakeFile('b.pdf', pdfBytes(100)),
      fakeFile('c.pdf', pdfBytes(100)),
    ];

    const outcome = await acceptFiles(
      files.map((entry) => entry.file),
      { ...BASE, maximumDocuments: 1 },
    );

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf']);
    expect(outcome.rejected.map((rejection) => rejection.name)).toEqual(['b.pdf', 'c.pdf']);
    expect(outcome.rejected.map((rejection) => rejection.error.kind)).toEqual([
      'InvalidInput',
      'InvalidInput',
    ]);
  });

  it('does not read a file it is about to refuse for the count', async () => {
    // The same ordering argument the size check makes, and the reason the count is checked
    // before the bytes are loaded: on a single-document route, a drop of ten files should
    // cost one read and not ten.
    const files = [fakeFile('a.pdf', pdfBytes(100)), fakeFile('b.pdf', pdfBytes(100))];

    await acceptFiles(
      files.map((entry) => entry.file),
      { ...BASE, maximumDocuments: 1 },
    );

    expect(files[1]?.reads.filter((read) => read === 'full')).toHaveLength(0);
  });

  it('does not let a refused file consume a slot a usable one needed', async () => {
    // The count check runs after the format check for the same reason the running total does.
    // Reversed, a photograph dropped first would take the one slot and the PDF behind it would
    // be refused for being second.
    const photo = fakeFile('holiday.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0, 0]));
    const good = fakeFile('a.pdf', pdfBytes(100));

    const outcome = await acceptFiles([photo.file, good.file], { ...BASE, maximumDocuments: 1 });

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf']);
    expect(outcome.rejected.map((rejection) => rejection.error.kind)).toEqual(['UnsupportedFormat']);
  });

  it('measures the count against what is already selected', async () => {
    // What a merge-shaped route passes: the real selection, so the bound is about the set
    // rather than about one drop. A single-document route passes zero instead, because its
    // next drop replaces what is there — the same judgement it makes about `selectedBytes`.
    const good = fakeFile('b.pdf', pdfBytes(100));

    const outcome = await acceptFiles([good.file], {
      ...BASE,
      maximumDocuments: 2,
      selectedCount: 2,
    });

    expect(outcome.accepted).toHaveLength(0);
    expect(outcome.rejected[0]?.error.kind).toBe('InvalidInput');
  });

  it('accepts nothing from nothing', async () => {
    const outcome = await acceptFiles([], BASE);
    expect(outcome).toEqual({ accepted: [], rejected: [] });
  });

  // SEC-11: the name is shown beside the message, never inside it.
  it('keeps the file name out of the error beside it', async () => {
    const photo = fakeFile('patient-scan-2026.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const outcome = await acceptFiles([photo.file], BASE);

    expect(outcome.rejected[0]?.name).toBe('patient-scan-2026.png');
    expect(JSON.stringify(outcome.rejected[0]?.error)).not.toContain('patient-scan');
  });
});

describe('reading the selection, when a run starts', () => {
  it('loads the contents in the order the user arranged', async () => {
    // FR-101: the order of the input is the order of the output, so a read that resolved
    // into the array as each file finished would quietly reorder the merge.
    const files = [
      fakeFile('first.pdf', pdfBytes(100)),
      fakeFile('second.pdf', pdfBytes(200)),
      fakeFile('third.pdf', pdfBytes(300)),
    ];
    const outcome = await acceptFiles(
      files.map((entry) => entry.file),
      { ...BASE, limits: { maxFileBytes: 1_000, maxTotalBytes: 10_000 } },
    );

    const documents = await readDocuments(outcome.accepted);

    expect(documents.map((document) => document.name)).toEqual(['first.pdf', 'second.pdf', 'third.pdf']);
    expect(documents.map((document) => document.bytes.length)).toEqual([100, 200, 300]);
    expect(documents.every((document) => document.format === 'pdf')).toBe(true);
  });

  it('reads each file exactly once', async () => {
    const files = [fakeFile('a.pdf', pdfBytes(100)), fakeFile('b.pdf', pdfBytes(100))];
    const outcome = await acceptFiles(
      files.map((entry) => entry.file),
      BASE,
    );

    await readDocuments(outcome.accepted);

    for (const entry of files) {
      expect(entry.reads.filter((read) => read === 'full')).toHaveLength(1);
    }
  });

  it('reads nothing for an empty selection', async () => {
    expect(await readDocuments([])).toEqual([]);
  });
});

describe('taking a file in to upload (FR-200, FR-220)', () => {
  const WORD: IntakeOptions = { ...BASE, acceptedFormats: ['docx', 'doc', 'odt', 'rtf', 'txt'], maximumDocuments: 1 };
  /** The first bytes of a ZIP archive, which is what a .docx is. */
  const zipBytes = (size: number): Uint8Array => {
    const bytes = new Uint8Array(size);
    bytes.set([0x50, 0x4b, 0x03, 0x04], 0);
    return bytes;
  };

  it('passes a file the browser cannot place to the server, which can', async () => {
    const letter = fakeFile('letter.docx', zipBytes(400));
    const outcome = await acceptForUpload([letter.file], WORD);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.accepted).toHaveLength(1);
    expect(outcome.accepted[0]).toMatchObject({ name: 'letter.docx', sizeBytes: 400 });
    expect(outcome.accepted[0]).not.toHaveProperty('format');
    // A kilobyte to judge it, and nothing more until the upload itself.
    expect(letter.reads).toEqual([`head:0-${SNIFF_BYTES}`]);
  });

  it('refuses a file it can already see is the wrong kind, before a byte is sent', async () => {
    const outcome = await acceptForUpload([fakeFile('letter.docx', pdfBytes(400)).file], WORD);
    expect(outcome.accepted).toEqual([]);
    expect(outcome.rejected[0]?.error).toEqual({
      kind: 'UnsupportedFormat',
      detail: { detected: 'pdf', accepted: WORD.acceptedFormats },
    });
  });

  it('refuses an oversized file without reading it (FR-221)', async () => {
    const big = fakeFile('big.docx', zipBytes(10), 5_000);
    const outcome = await acceptForUpload([big.file], WORD);
    expect(outcome.rejected[0]?.error.kind).toBe('FileTooLarge');
    expect(big.reads).toEqual([]);
  });

  it('keeps to the route\'s one document', async () => {
    const outcome = await acceptForUpload(
      [fakeFile('a.docx', zipBytes(10)).file, fakeFile('b.docx', zipBytes(10)).file],
      WORD,
    );
    expect(outcome.accepted).toHaveLength(1);
    expect(outcome.rejected[0]?.error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'file-selection' } });
  });

  it('hands back the platform file it was given, for the form body', async () => {
    const letter = fakeFile('letter.docx', zipBytes(10));
    const outcome = await acceptForUpload([letter.file], WORD);
    expect(outcome.accepted[0]?.file).toBe(letter.file);
  });
});

describe('what intake says, from what the route accepts (UI-02)', () => {
  const rendered = (formats: readonly FormatId[], maximumDocuments: MaximumDocuments) => {
    const words = intakeWordsFor(en, formats, maximumDocuments);
    return {
      heading: renderString(en, words.heading),
      prompt: renderString(en, words.dropPrompt),
      browse: renderString(en, words.browse),
      formats: renderString(en, words.formats.id, words.formats.params),
    };
  };
  /** What the route for `id` says, from its own registry entry. */
  const routeWords = (id: string) => {
    const tool = findTool(id);
    if (tool === undefined) throw new Error(`no tool ${id}`);
    return rendered(tool.acceptedFormats, tool.maximumDocuments);
  };

  it('keeps the plural PDF wording where a route takes any number of PDFs', () => {
    expect(routeWords('merge-pdf')).toEqual({
      heading: 'Add your PDF files',
      prompt: 'Drag your PDFs here',
      browse: 'Choose files',
      formats: 'PDF files only.',
    });
  });

  it.each(['split-pdf', 'compress-pdf', 'protect-pdf', 'redact-pdf'])(
    'asks %s, which takes one document, for one PDF',
    (id) => {
      expect(routeWords(id)).toEqual({
        heading: 'Add your PDF',
        prompt: 'Drag your PDF here',
        browse: 'Choose a file',
        formats: 'PDF files only.',
      });
    },
  );

  it('keeps the plural on a route that takes two PDFs', () => {
    expect(routeWords('compare-pdf')).toMatchObject({ heading: 'Add your PDF files', browse: 'Choose files' });
  });

  it.each(['jpg-to-pdf', 'scan-to-pdf'])('asks %s for pictures, and names the formats', (id) => {
    expect(routeWords(id)).toEqual({
      heading: 'Add your pictures',
      prompt: 'Drag your pictures here',
      browse: 'Choose files',
      formats: 'Accepted: JPEG image or PNG image.',
    });
  });

  it.each(['add-watermark', 'sign-pdf'])('asks %s for a PDF, and offers a picture', (id) => {
    const words = routeWords(id);
    expect(words.heading).toBe('Add your PDF');
    expect(words.prompt).toBe('Drag your PDF here, and a picture if you are using one');
    expect(words.formats).toBe('Accepted: PDF, PNG image or JPEG image.');
  });

  // No route does these today; the words must still be true when one does.
  it('asks a one-document route that takes only pictures for one picture', () => {
    expect(rendered(['jpg', 'png'], 1)).toMatchObject({ heading: 'Add your picture', prompt: 'Drag your picture here' });
  });

  it('asks a one-document route that takes a PDF or a picture for a file, naming neither', () => {
    expect(rendered(['pdf', 'jpg'], 1)).toMatchObject({ heading: 'Add your file', prompt: 'Drag your file here' });
  });

  it.each(TOOL_REGISTRY.filter((tool) => tool.tier === 'client'))(
    '$id is told "PDF" only if PDF is all it takes',
    ({ acceptedFormats, maximumDocuments }) => {
      const words = rendered(acceptedFormats, maximumDocuments);
      const pdfOnly = acceptedFormats.every((format) => format === 'pdf');
      expect(words.formats === 'PDF files only.').toBe(pdfOnly);
      for (const format of acceptedFormats) {
        if (!pdfOnly) expect(words.formats).toContain(en[`label.format.${format}`]);
      }
    },
  );

  it.each(TOOL_REGISTRY.filter((tool) => tool.tier === 'client' && tool.maximumDocuments === 1))(
    '$id, which takes one document, asks for it in the singular',
    ({ acceptedFormats, maximumDocuments }) => {
      const words = rendered(acceptedFormats, maximumDocuments);
      for (const line of [words.heading, words.prompt, words.browse]) expect(line).not.toMatch(/files|PDFs|pictures/);
    },
  );
});
