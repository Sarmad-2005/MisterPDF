/**
 * What the island hands the tool — FR-102, UI-10, INV-4.
 *
 * `optionsFrom` is the island's one decision: it turns the form's state into
 * `SplitPdfOptions` or into the refusal the user sees instead, before a worker exists. The
 * component around it is not tested, because this project installs no DOM renderer and
 * merge's island is untested for the same reason; the decision is pulled out so that it can
 * be.
 *
 * Two things matter here. That nothing malformed reaches the worker, and that the refusals
 * carry the same kinds the tool itself produces for the same mistakes — so a range that is
 * merely out of bounds, which only the worker can know, reads identically to one that was
 * never a range at all.
 */

import { describe, expect, it } from 'vitest';

import { optionsFrom } from '../SplitPdfTool.js';

const CAP = 500;

describe('building the options', () => {
  it('reads a page-range list', () => {
    const result = optionsFrom('ranges', '1-3, 7', '1', 'files', CAP);
    expect(result).toEqual({
      options: {
        mode: 'ranges',
        ranges: [
          { from: 1, to: 3 },
          { from: 7, to: 7 },
        ],
        delivery: 'files',
        maxDocuments: CAP,
      },
    });
  });

  it('reads an interval', () => {
    const result = optionsFrom('interval', '', '5', 'archive', CAP);
    expect(result).toEqual({
      options: { mode: 'interval', pagesPerFile: 5, delivery: 'archive', maxDocuments: CAP },
    });
  });

  it('needs nothing for bookmarks', () => {
    // The cut points are in the document, which is why this is the one mode that can only
    // fail in the worker.
    const result = optionsFrom('bookmarks', 'ignored', 'ignored', 'files', CAP);
    expect(result).toEqual({
      options: { mode: 'bookmarks', delivery: 'files', maxDocuments: CAP },
    });
  });

  it('carries the output cap through, rather than holding one of its own', () => {
    // INV-4 and DC-09: the number comes from the environment by way of the route. An island
    // with its own figure would be a hardcoded limit in client code.
    const result = optionsFrom('interval', '', '2', 'files', 7);
    expect('options' in result && result.options.maxDocuments).toBe(7);
  });

  it('ignores the other mode\u2019s input', () => {
    // The form keeps both fields' state so that switching modes does not lose what was
    // typed. What must not happen is one mode reading the other's box.
    const result = optionsFrom('interval', 'not a range at all', '3', 'files', CAP);
    expect('options' in result).toBe(true);
  });
});

describe('refusing before a worker exists', () => {
  it.each([
    ['nothing typed', ''],
    ['words', 'abc'],
    ['a range that runs backwards', '3-1'],
    ['page zero', '0'],
  ])('refuses a range list that is %s', (_label, text) => {
    const result = optionsFrom('ranges', text, '1', 'files', CAP);
    expect('error' in result && result.error.kind).toBe('InvalidInput');
    // The same kind and the same expectation the tool produces for a range that is out of
    // bounds, so one mistake reads as one message however far it got.
    expect('error' in result && result.error.detail).toEqual({ expectation: 'page-range' });
  });

  it.each([
    ['nothing typed', ''],
    ['zero', '0'],
    ['a negative number', '-2'],
    ['a fraction', '1.5'],
    ['exponent notation', '1e3'],
    ['words', 'two'],
    // `Number.parseInt` would read this as 3 and turn a typo into a plausible wrong answer.
    ['digits with a suffix', '3abc'],
  ])('refuses an interval that is %s', (_label, text) => {
    const result = optionsFrom('interval', '', text, 'files', CAP);
    expect('error' in result && result.error.kind).toBe('InvalidInput');
    expect('error' in result && result.error.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('refuses an interval larger than a number can hold', () => {
    const result = optionsFrom('interval', '', '9'.repeat(20), 'files', CAP);
    expect('error' in result && result.error.kind).toBe('InvalidInput');
  });

  it('carries nothing about the document in what it refuses with', () => {
    // SEC-11, FR-720. The typed text is the user's own input rather than something read out
    // of their document, but it has no business in an error payload either: `InvalidInput`
    // names the expectation and never the value.
    const result = optionsFrom('ranges', 'patient-record-2026', '1', 'files', CAP);
    expect(JSON.stringify('error' in result ? result.error : {})).not.toContain('patient-record');
  });
});
