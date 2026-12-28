/**
 * The four formats, as catalogue keys — FR-108, UI-11.
 *
 * This island's one decision, and the one worth asserting: every format offered has both a
 * label somebody reads and a **template that is drawn into their document**. The second is
 * the unusual half. A tool that assembled "Page 3 of 10" itself would have baked English into
 * every output file, in the one place no translation could reach — so the words are catalogue
 * entries and the tool is handed one.
 *
 * A label with no template beside it is a radio button that stamps nothing, and the type
 * system cannot see it: both keys are `StringId`s and both exist. What catches it is checking
 * that the template actually holds a token the tool substitutes.
 */

import { describe, expect, it } from 'vitest';
import { en, expandTokens, TOKEN_NAMES } from '@misterpdf/core';

import { FORMATS, formatLabelId, formatTemplateId } from '../AddPageNumbersTool.js';

const VALUES = Object.freeze({ n: 3, total: 10, date: '', pages: 10 });

describe('the formats FR-108 asks for', () => {
  it('offers four of them, each distinct', () => {
    expect(FORMATS).toHaveLength(4);
    expect(new Set(FORMATS).size).toBe(4);
  });

  it.each(FORMATS)('%s has a label with words in it', (format) => {
    expect(en[formatLabelId(format)].trim().length).toBeGreaterThan(0);
  });

  it.each(FORMATS)('%s has a template that draws a number', (format) => {
    // The assertion that catches a label with no template: a template with no token in it
    // would stamp the same fixed string on every page.
    const template = en[formatTemplateId(format)];
    expect(template, format).toMatch(/\{(n|total|pages|date)\}/);
  });

  it.each(FORMATS)('%s expands to something with no braces left in it', (format) => {
    const drawn = expandTokens(en[formatTemplateId(format)], VALUES);
    expect(drawn, format).not.toMatch(/\{\w+\}/);
    expect(drawn, format).toContain('3');
  });

  it('uses only tokens the tool knows', () => {
    for (const format of FORMATS) {
      for (const match of en[formatTemplateId(format)].matchAll(/\{(\w+)\}/g)) {
        expect(TOKEN_NAMES as readonly string[], format).toContain(match[1]);
      }
    }
  });

  it('keeps the label and the template separate', () => {
    // They read similarly — "Page 1 of 10" and `Page {n} of {total}` — and conflating them
    // would put a literal "{n}" on somebody's page or a token in a radio button's name.
    for (const format of FORMATS) {
      expect(en[formatLabelId(format)], format).not.toMatch(/\{\w+\}/);
    }
  });

  it('covers the four shapes the requirement names', () => {
    // FR-108: "configurable format". Bare number, number with total, the word Page, and both.
    expect(en[formatTemplateId('plain')]).toBe('{n}');
    expect(en[formatTemplateId('of-total')]).toContain('{total}');
    expect(en[formatTemplateId('page-number')]).not.toContain('{total}');
    expect(en[formatTemplateId('page-of-total')]).toContain('{total}');
  });
});
