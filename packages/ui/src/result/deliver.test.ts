/**
 * Result delivery — UI-05.
 *
 * `saveBlob` is not tested here: it is five lines of DOM, and a test of it would assert that
 * `click()` was called on an anchor, which is a restatement rather than a check.
 *
 * Neither is the archive's naming rule, which moved to `packages/archive` along with the
 * packer and is tested there once instead of here and inside Split PDF (D-10). What is left
 * for this file is the part that is about the browser: the MIME type a result is offered
 * as, and that `zipOf` hands back a `Blob` of a real archive rather than of something only
 * this project can open.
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

  // There is no fallback any more, and that is the assertion. `mediaTypeFor` is total over
  // `FormatId`, so a format the taxonomy has cannot reach the user as
  // `application/octet-stream` — which is what the partial table here used to produce for
  // fourteen of the eighteen formats.
  it('declares a real type for a format no tool produces yet', () => {
    const document: OutputDocument = { ...outputDocument('a.pdf', 'x'), format: 'odt' };
    expect(blobOf(document).type).toBe('application/vnd.oasis.opendocument.text');
  });
});

describe('several documents', () => {
  it('becomes a blob of a real ZIP', async () => {
    const blob = await zipOf([outputDocument('one.pdf', 'first'), outputDocument('two.pdf', 'second')]);
    const bytes = await bytesOf(blob);

    expect(blob.type).toBe('application/zip');
    // The local file header signature, so the assertion is about the file and not only
    // about what the library said it produced.
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const unpacked = unzipSync(bytes);
    expect(Object.keys(unpacked).sort()).toEqual(['one.pdf', 'two.pdf']);
    expect(new TextDecoder().decode(unpacked['one.pdf'])).toBe('first');
  });

  it('packs a single document, for the caller that asks', async () => {
    const blob = await zipOf([outputDocument('only.pdf', 'content')]);
    expect(Object.keys(unzipSync(await bytesOf(blob)))).toEqual(['only.pdf']);
  });
});
