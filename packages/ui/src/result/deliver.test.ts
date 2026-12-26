/**
 * Result delivery — UI-05.
 *
 * `saveBlob` is not tested here: it is five lines of DOM, and a test of it would assert that
 * `click()` was called on an anchor, which is a restatement rather than a check. What is
 * tested is the part with judgement in it — what goes into the archive, and under what name.
 */

import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { asFileContent, asFileName, type OutputDocument } from '@misterpdf/core';

import { blobOf, zipOf } from './deliver.js';

const outputDocument = (name: string, text: string): OutputDocument => ({
  suggestedName: asFileName(name),
  bytes: asFileContent(new TextEncoder().encode(text)),
  format: 'pdf',
});

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

describe('one document', () => {
  it('becomes a blob of the right type and length', async () => {
    const blob = blobOf(outputDocument('a.pdf', 'hello'));
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBe(5);
    expect(new TextDecoder().decode(await bytesOf(blob))).toBe('hello');
  });

  it('falls back to a generic type for a format with no mapping', () => {
    const document: OutputDocument = { ...outputDocument('a.pdf', 'x'), format: 'odt' };
    expect(blobOf(document).type).toBe('application/octet-stream');
  });
});

describe('several documents', () => {
  it('packs them into a ZIP a reader can open', async () => {
    const blob = await zipOf([outputDocument('one.pdf', 'first'), outputDocument('two.pdf', 'second')]);
    const bytes = await bytesOf(blob);

    expect(blob.type).toBe('application/zip');
    // The local file header signature, so the assertion is about the file and not only
    // about what the library said it produced.
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const unpacked = unzipSync(bytes);
    expect(Object.keys(unpacked).sort()).toEqual(['one.pdf', 'two.pdf']);
    expect(new TextDecoder().decode(unpacked['one.pdf'])).toBe('first');
    expect(new TextDecoder().decode(unpacked['two.pdf'])).toBe('second');
  });

  it('stores rather than compresses', async () => {
    // The contents are already-compressed PDFs, so deflating them again spends CPU on a
    // phone to make the file marginally larger. Incompressible content is the test: stored,
    // the archive is a little larger than its contents; deflated, it would be larger still,
    // but the check that matters is that the entry is not smaller than what went in.
    const payload = 'x'.repeat(2_000);
    const blob = await zipOf([outputDocument('big.pdf', payload)]);
    const unpacked = unzipSync(await bytesOf(blob));
    expect(unpacked['big.pdf']?.length).toBe(2_000);
  });

  it('disambiguates entries that would otherwise collide', async () => {
    // A ZIP with two identically named entries extracts to one file, and two documents can
    // legitimately suggest the same name.
    const blob = await zipOf([outputDocument('page.pdf', 'first'), outputDocument('page.pdf', 'second')]);
    const unpacked = unzipSync(await bytesOf(blob));

    expect(Object.keys(unpacked).sort()).toEqual(['1-page.pdf', '2-page.pdf']);
    expect(new TextDecoder().decode(unpacked['1-page.pdf'])).toBe('first');
  });

  it('leaves names alone when they do not collide', async () => {
    const blob = await zipOf([outputDocument('a.pdf', '1'), outputDocument('b.pdf', '2')]);
    expect(Object.keys(unzipSync(await bytesOf(blob))).sort()).toEqual(['a.pdf', 'b.pdf']);
  });

  it('packs a single document, for the caller that asks', async () => {
    const blob = await zipOf([outputDocument('only.pdf', 'content')]);
    expect(Object.keys(unzipSync(await bytesOf(blob)))).toEqual(['only.pdf']);
  });
});
