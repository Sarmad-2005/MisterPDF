/**
 * Output names — D-4, INV-6.
 *
 * Six of these cases were written twice, once in each of the two tool suites, which is
 * what put this function here. The rest are the cases a programmatic caller (FR-601) can
 * produce and a file picker cannot.
 */

import { describe, expect, it } from 'vitest';
import { asFileName } from '../errors/forbidden.js';
import type { FormatId } from '../errors/kinds.js';

import { derivedName, extensionFor, stemOf } from './names.js';

describe('stemOf', () => {
  it.each([
    ['report.pdf', 'report'],
    ['REPORT.PDF', 'REPORT'],
    ['Report.Pdf', 'Report'],
    ['notes', 'notes'],
    ['  spaced  ', 'spaced'],
    ['', 'document'],
    ['.pdf', 'document'],
  ])('reads %j as %j', (name, expected) => {
    expect(stemOf(asFileName(name), 'pdf')).toBe(expected);
  });

  it('strips the extension the caller names, not the last dot', () => {
    // The reason this takes a format argument. A function guessing from the last dot would
    // turn a version suffix into an extension and lose it.
    expect(stemOf(asFileName('report.v2'), 'pdf')).toBe('report.v2');
    expect(stemOf(asFileName('report.v2.pdf'), 'pdf')).toBe('report.v2');
  });

  it('strips the format it was actually given', () => {
    // FR-111: JPG to PDF strips .jpg, and would otherwise produce `holiday.jpg-converted`.
    expect(stemOf(asFileName('holiday.jpg'), 'jpg')).toBe('holiday');
    expect(stemOf(asFileName('holiday.jpg'), 'pdf')).toBe('holiday.jpg');
  });

  it('keeps a name that is only an extension of another format', () => {
    expect(stemOf(asFileName('archive.zip'), 'pdf')).toBe('archive.zip');
  });
});

describe('derivedName', () => {
  it('joins the stem and its parts with the extension', () => {
    expect(derivedName('invoice-january', ['merged'], 'pdf')).toBe('invoice-january-merged.pdf');
    expect(derivedName('report', ['01', '1-3'], 'pdf')).toBe('report-01-1-3.pdf');
  });

  it('adds nothing for a caller with no parts', () => {
    expect(derivedName('report', [], 'zip')).toBe('report.zip');
  });

  it('drops empty and whitespace-only parts rather than leaving a double separator', () => {
    // Reachable: a bookmark title that sanitises to nothing is an empty label.
    expect(derivedName('report', ['', '  ', '4'], 'pdf')).toBe('report-4.pdf');
  });

  it('brands the result, so it cannot reach an error detail or a log', () => {
    // The brand is the whole of INV-6's enforcement here, and it survives the derivation.
    // A plain string would be assignable to anything that takes one.
    const name: string = derivedName('report', [], 'pdf');
    expect(name).toBe('report.pdf');
  });
});

describe('extensionFor', () => {
  it('gives every format a dotted, lower-case extension', () => {
    const formats: readonly FormatId[] = [
      'pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'xlsx', 'xls', 'ods',
      'csv', 'pptx', 'ppt', 'odp', 'jpg', 'png', 'html', 'md', 'zip',
    ];
    for (const format of formats) {
      const extension = extensionFor(format);
      expect(extension, format).toMatch(/^\.[a-z]+$/);
      expect(extension, format).toBe(extension.toLowerCase());
    }
  });

  it('spells each format as the format itself is written', () => {
    // Not a tautology: it is the assertion that nobody has mapped `jpg` to `.jpeg` or
    // `md` to `.markdown`, which is where an output name stops matching what a user's
    // operating system expects to open.
    expect(extensionFor('pdf')).toBe('.pdf');
    expect(extensionFor('docx')).toBe('.docx');
    expect(extensionFor('jpg')).toBe('.jpg');
    expect(extensionFor('md')).toBe('.md');
  });
});
