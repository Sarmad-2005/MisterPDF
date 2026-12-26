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
import type { FormatId } from '@misterpdf/core';

import { acceptFiles } from './accept.js';
import { readDocuments } from './read.js';
import { SNIFF_BYTES, sniffFormat } from './sniff.js';
import { checkFileSize, checkFormat, checkTotalSize, type IntakeLimits } from './validate.js';

const LIMITS: IntakeLimits = { maxFileBytes: 1_000, maxTotalBytes: 2_500 };
const PDF_ONLY: readonly FormatId[] = ['pdf'];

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

    const outcome = await acceptFiles([good1.file, photo.file, good2.file], {
      acceptedFormats: PDF_ONLY,
      limits: LIMITS,
      selectedBytes: 0,
    });

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf', 'b.pdf']);
    expect(outcome.rejected).toHaveLength(1);
    expect(outcome.rejected[0]?.name).toBe('holiday.jpg');
    expect(outcome.rejected[0]?.error.kind).toBe('UnsupportedFormat');
  });

  it('gives a tool the format it established, not the first one the route accepts', async () => {
    const file = fakeFile('a.pdf', pdfBytes(100));
    const outcome = await acceptFiles([file.file], {
      acceptedFormats: ['pdf'],
      limits: LIMITS,
      selectedBytes: 0,
    });
    expect(outcome.accepted[0]?.format).toBe('pdf');
  });

  it('does not read the contents of a file it accepts', async () => {
    // The bytes are read when a run starts, not when a file is dropped. Transferring them
    // to the worker detaches them, so a selection that held its own contents would be
    // emptied by a merge that failed — and holding every document from the drop until the
    // user presses start spends the HW-02 budget on waiting.
    const good = fakeFile('a.pdf', pdfBytes(100));

    await acceptFiles([good.file], { acceptedFormats: PDF_ONLY, limits: LIMITS, selectedBytes: 0 });

    expect(good.reads).toEqual([`head:0-${SNIFF_BYTES}`]);
  });

  // The ordering assertions.
  it('never reads an oversized file', async () => {
    const huge = fakeFile('huge.pdf', pdfBytes(10), 50_000);

    const outcome = await acceptFiles([huge.file], {
      acceptedFormats: PDF_ONLY,
      limits: LIMITS,
      selectedBytes: 0,
    });

    expect(outcome.rejected[0]?.error.kind).toBe('FileTooLarge');
    // Not even the first kilobyte. Loading 600MB to discover it exceeds a 50MB limit is how
    // a tab gets killed by the check meant to protect it.
    expect(huge.reads).toEqual([]);
  });

  it('reads only the head of a file it is about to refuse for its format', async () => {
    const photo = fakeFile('holiday.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    await acceptFiles([photo.file], { acceptedFormats: PDF_ONLY, limits: LIMITS, selectedBytes: 0 });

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

    const outcome = await acceptFiles([photo.file, good.file], {
      acceptedFormats: PDF_ONLY,
      limits: tightTotal,
      selectedBytes: 0,
    });

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf']);
    expect(outcome.rejected.map((rejection) => rejection.error.kind)).toEqual(['UnsupportedFormat']);
  });

  it('measures the total against what is already selected', async () => {
    const good = fakeFile('a.pdf', pdfBytes(900));

    const outcome = await acceptFiles([good.file], {
      acceptedFormats: PDF_ONLY,
      limits: LIMITS,
      selectedBytes: 2_000,
    });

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
      { acceptedFormats: PDF_ONLY, limits: LIMITS, selectedBytes: 0 },
    );

    expect(outcome.accepted.map((document) => document.name)).toEqual(['a.pdf', 'b.pdf']);
    expect(outcome.rejected.map((rejection) => rejection.name)).toEqual(['c.pdf']);
  });

  it('accepts nothing from nothing', async () => {
    const outcome = await acceptFiles([], {
      acceptedFormats: PDF_ONLY,
      limits: LIMITS,
      selectedBytes: 0,
    });
    expect(outcome).toEqual({ accepted: [], rejected: [] });
  });

  // SEC-11: the name is shown beside the message, never inside it.
  it('keeps the file name out of the error beside it', async () => {
    const photo = fakeFile('patient-scan-2026.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const outcome = await acceptFiles([photo.file], {
      acceptedFormats: PDF_ONLY,
      limits: LIMITS,
      selectedBytes: 0,
    });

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
      { acceptedFormats: PDF_ONLY, limits: { maxFileBytes: 1_000, maxTotalBytes: 10_000 }, selectedBytes: 0 },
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
      { acceptedFormats: PDF_ONLY, limits: LIMITS, selectedBytes: 0 },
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
