/**
 * The contract checks every tool makes — D-5, D-6, FR-601, FR-103 to FR-106.
 *
 * These can only fire for a caller that did not come through intake, which is the whole
 * reason they exist. The web tier's registry and intake make them unreachable; the
 * server-side equivalent and the programmatic interface do not.
 */

import { describe, expect, it } from 'vitest';
import { asFileContent, asFileName } from '../errors/forbidden.js';
import type { FormatId } from '../errors/kinds.js';
import type { InputDocument } from './contract.js';

import {
  checkAcceptedFormats,
  checkDocumentCount,
  checkPageOrder,
  checkPageSelection,
} from './checks.js';

const document_ = (format: FormatId = 'pdf'): InputDocument => ({
  name: asFileName('input.pdf'),
  bytes: asFileContent(new Uint8Array([1])),
  format,
});

const documents = (count: number): readonly InputDocument[] =>
  Array.from({ length: count }, () => document_());

describe('checkDocumentCount', () => {
  it('accepts a count inside the bounds', () => {
    expect(checkDocumentCount(documents(3), { min: 1 })).toBeUndefined();
    expect(checkDocumentCount(documents(1), { min: 1, max: 1 })).toBeUndefined();
  });

  it('refuses too few', () => {
    // Merge with nothing selected. The interface cannot produce it; FR-601 can.
    expect(checkDocumentCount([], { min: 1 })).toEqual({
      kind: 'InvalidInput',
      detail: { expectation: 'file-selection' },
    });
  });

  it('refuses too many', () => {
    // "Split these two documents" has no single reading: the page numbers would refer to
    // two different documents.
    expect(checkDocumentCount(documents(2), { min: 1, max: 1 })?.kind).toBe('InvalidInput');
  });

  it('treats an absent maximum as unbounded', () => {
    expect(checkDocumentCount(documents(500), { min: 1 })).toBeUndefined();
  });

  it('refuses both directions with the same kind and expectation', () => {
    // One instruction — change what you selected — so one message (UI-10).
    const tooFew = checkDocumentCount([], { min: 1, max: 1 });
    const tooMany = checkDocumentCount(documents(2), { min: 1, max: 1 });
    expect(tooFew).toEqual(tooMany);
  });
});

describe('checkAcceptedFormats', () => {
  it('accepts what the tool accepts', () => {
    expect(checkAcceptedFormats(documents(2), ['pdf'])).toBeUndefined();
  });

  it('accepts a tool that takes several formats', () => {
    expect(
      checkAcceptedFormats([document_('jpg'), document_('png')], ['jpg', 'png']),
    ).toBeUndefined();
  });

  it('refuses the first offending format, and names the set the route advertises', () => {
    const error = checkAcceptedFormats([document_('pdf'), document_('xlsx')], ['pdf']);
    expect(error).toEqual({
      kind: 'UnsupportedFormat',
      detail: { detected: 'xlsx', accepted: ['pdf'] },
    });
  });

  it('reports one format even when several are wrong', () => {
    // A user who dropped a spreadsheet and a photograph is being told the same thing twice.
    const error = checkAcceptedFormats([document_('xlsx'), document_('png')], ['pdf']);
    expect(error?.kind).toBe('UnsupportedFormat');
    expect(error?.detail).toEqual({ detected: 'xlsx', accepted: ['pdf'] });
  });

  it('accepts an empty input, leaving the count to the other check', () => {
    // Two checks, two jobs. One that refused an empty list here would make the count check
    // unreachable and the refusal wrong: nothing about an empty selection is a format.
    expect(checkAcceptedFormats([], ['pdf'])).toBeUndefined();
  });
});

/**
 * The page checks — FR-103 to FR-106.
 *
 * `pages/selection.test.ts` covers the set arithmetic. What is covered here is the half this
 * file adds: that both mistakes resolve to the same kind, and that the stronger check is
 * actually stronger than the weaker one — which is the only reason there are two of them.
 */
describe('checkPageSelection', () => {
  it('accepts a selection the document can satisfy', () => {
    expect(checkPageSelection([0, 4, 9], 10)).toBeUndefined();
  });

  it('refuses an empty selection', () => {
    expect(checkPageSelection([], 10)).toEqual({
      kind: 'InvalidInput',
      detail: { expectation: 'page-selection' },
    });
  });

  it('refuses a page the document has not got, with the same kind', () => {
    // One instruction answers both — change what you chose — so one kind says it (UI-10).
    expect(checkPageSelection([10], 10)).toEqual({
      kind: 'InvalidInput',
      detail: { expectation: 'page-selection' },
    });
  });

  it('refuses a selection against a document of no pages', () => {
    expect(checkPageSelection([0], 0)?.kind).toBe('InvalidInput');
  });
});

describe('checkPageOrder', () => {
  it('accepts a rearrangement of the whole document', () => {
    expect(checkPageOrder([2, 0, 1], 3)).toBeUndefined();
  });

  it('accepts the order the document is already in', () => {
    expect(checkPageOrder([0, 1, 2], 3)).toBeUndefined();
  });

  it('refuses an order that drops a page', () => {
    expect(checkPageOrder([0, 1], 3)?.detail).toEqual({ expectation: 'page-selection' });
  });

  it('is stronger than the selection check, which is why both exist', () => {
    // In bounds, right length, silently duplicates page 0 and loses page 2. The weaker check
    // passes it; if this ever stops failing, FR-105 returns documents with the wrong pages in
    // them and nothing says so.
    expect(checkPageSelection([0, 0, 1], 3)).toBeUndefined();
    expect(checkPageOrder([0, 0, 1], 3)?.kind).toBe('InvalidInput');
  });
});
