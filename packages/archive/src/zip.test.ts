/**
 * The ZIP packer — UI-05, FR-102, D-10.
 *
 * The success path is one assertion. What these are mostly about is the naming decision,
 * because that is the part that was in dispute and the part a future change is most likely
 * to get wrong in a way nothing notices: a packer that quietly renames its entries produces
 * a correct archive full of wrong file names.
 */

import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { asFileContent, asFileName, type OutputDocument } from '@misterpdf/core';

import { packArchive } from './zip.js';

const document_ = (name: string, body: string): OutputDocument => ({
  suggestedName: asFileName(name),
  bytes: asFileContent(new TextEncoder().encode(body)),
  format: 'pdf',
});

const entriesOf = async (documents: readonly OutputDocument[]): Promise<string[]> =>
  Object.keys(unzipSync(await packArchive(documents)));

describe('packing', () => {
  it('packs every document', async () => {
    expect(await entriesOf([document_('a.pdf', 'A'), document_('b.pdf', 'B')])).toEqual([
      'a.pdf',
      'b.pdf',
    ]);
  });

  it('keeps the bytes intact', async () => {
    const packed = await packArchive([document_('report.pdf', 'the contents')]);
    const extracted = unzipSync(packed)['report.pdf'];
    expect(new TextDecoder().decode(extracted)).toBe('the contents');
  });

  it('packs an empty set without failing', async () => {
    // Reachable from the programmatic interface (FR-601), where nothing stops a caller
    // asking for an archive of nothing. An empty ZIP is a valid ZIP.
    expect(await entriesOf([])).toEqual([]);
  });

  /**
   * Stored rather than deflated. Asserted on incompressible input, because a run of
   * identical bytes would deflate to less than its own length and make the comparison
   * meaningless — which is the test passing for the wrong reason.
   */
  it('stores rather than compresses', async () => {
    const body = Array.from({ length: 2048 }, (_, index) => String.fromCharCode(32 + (index * 37) % 95)).join('');
    const packed = await packArchive([document_('noise.pdf', body)]);
    expect(packed.length).toBeGreaterThan(body.length);
  });
});

/**
 * D-10. The ordinal belongs in the suggested name the tool produced, not here.
 *
 * These are the assertions that keep that decision from being quietly reversed by someone
 * adding a `naming` option back. See `zip.ts` for why.
 */
describe('naming', () => {
  it('uses the name the tool suggested, unchanged', async () => {
    expect(await entriesOf([document_('report-01-1-3.pdf', 'A')])).toEqual(['report-01-1-3.pdf']);
  });

  it('adds no ordinal to a set whose names are already distinct', async () => {
    const names = await entriesOf([
      document_('report-1-3.pdf', 'A'),
      document_('report-4-9.pdf', 'B'),
      document_('report-10-12.pdf', 'C'),
    ]);
    expect(names).toEqual(['report-1-3.pdf', 'report-4-9.pdf', 'report-10-12.pdf']);
    for (const name of names) expect(name).not.toMatch(/^\d+-/);
  });

  it('disambiguates only the entries that collide', async () => {
    // Two chapters called "Notes", and one that is not. The third keeps its own name:
    // a collision is a property of the pair, not of the set.
    expect(
      await entriesOf([
        document_('book-notes.pdf', 'A'),
        document_('book-notes.pdf', 'B'),
        document_('book-preface.pdf', 'C'),
      ]),
    ).toEqual(['1-book-notes.pdf', '2-book-notes.pdf', 'book-preface.pdf']);
  });

  it('loses no document to a collision', async () => {
    // The failure this rule exists to prevent: a ZIP with two identically named entries
    // extracts to one file, and the user is silently short a chapter.
    expect(await entriesOf([document_('same.pdf', 'A'), document_('same.pdf', 'B')])).toHaveLength(2);
  });
});
