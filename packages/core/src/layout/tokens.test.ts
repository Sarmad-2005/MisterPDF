/**
 * Token substitution — FR-108, FR-110.
 *
 * The mechanism that keeps English out of users' documents. A tool that built
 * `'Page ' + n + ' of ' + total` would have baked one language into every output file, in the
 * one place no translation could reach, so the words arrive as a template and this puts the
 * numbers into it.
 */

import { describe, expect, it } from 'vitest';

import { en } from '../strings/en.js';
import { expandTokens, TOKEN_NAMES } from './tokens.js';

const VALUES = Object.freeze({ n: 3, total: 10, date: '28 December 2026', pages: 12 });

describe('substitution', () => {
  it('replaces each token with its value', () => {
    expect(expandTokens('Page {n} of {total}', VALUES)).toBe('Page 3 of 10');
  });

  it.each(TOKEN_NAMES)('knows %s', (name) => {
    expect(expandTokens(`<{${name}}>`, VALUES)).not.toContain('{');
  });

  it('replaces every occurrence, not only the first', () => {
    expect(expandTokens('{n}/{n}', VALUES)).toBe('3/3');
  });

  it('puts the date in as it was given, already formatted', () => {
    // The tool has no clock and no locale — `ToolContext` is a progress callback and an
    // abort signal — so whoever knows what language the user is in formats it.
    expect(expandTokens('{date}', VALUES)).toBe('28 December 2026');
  });

  it('keeps the page count distinct from the number being stamped', () => {
    // Two tokens one letter apart, which is why one of them is `{n}` rather than `{page}`.
    expect(expandTokens('{n} / {pages}', VALUES)).toBe('3 / 12');
  });

  it('leaves a template with no tokens exactly as it was', () => {
    // The common case for a header: most people type a document title, not a formula.
    expect(expandTokens('Quarterly report', VALUES)).toBe('Quarterly report');
    expect(expandTokens('', VALUES)).toBe('');
  });
});

describe('the catalogue and the expander agree', () => {
  it('substitutes every token the shipped templates use', () => {
    // The third party to this agreement, and the reason the names live in `packages/core`:
    // the templates are catalogue entries, because the words they carry end up inside the
    // user's document and a translator owns them. A template using a token the expander does
    // not know would be drawn onto somebody's page with the braces still in it.
    const templates = Object.entries(en).filter(([id]) => id.endsWith('.template'));
    expect(templates.length).toBeGreaterThan(0);
    for (const [id, template] of templates) {
      expect(expandTokens(template, VALUES), id).not.toMatch(/\{\w+\}/);
    }
  });
});

describe('what it does not touch', () => {
  it('leaves an unrecognised token as the user typed it', () => {
    // Eating it would silently remove a literal brace somebody wanted; refusing would make
    // `{` unusable in a footer.
    expect(expandTokens('{title} {n}', VALUES)).toBe('{title} 3');
  });

  it('leaves a lone brace alone', () => {
    expect(expandTokens('a { b } c', VALUES)).toBe('a { b } c');
  });

  it('is case-sensitive, so a near miss is left visible rather than guessed at', () => {
    expect(expandTokens('{N}', VALUES)).toBe('{N}');
  });

  it('does not expand a token produced by another token', () => {
    // One pass. Nothing in the values can contain a brace today; the day a token's value is
    // user-supplied text, a recursive expander becomes a way to loop forever.
    expect(expandTokens('{date}', { ...VALUES, date: '{n}' })).toBe('{n}');
  });
});
