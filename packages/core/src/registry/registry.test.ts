/**
 * The registry's own consistency — INV-5, DC-02, FR-502, FR-503.
 *
 * The registry/route mismatch test lives in `apps/web`, because routes do. This is the
 * other half: that an entry is well formed, and that the words every generated route needs
 * are actually in the catalogue and worth reading.
 *
 * `StringCatalogue` already makes *presence* a compile-time property. What it cannot see is
 * substance — a route whose explanatory content is a heading and four words satisfies the
 * type, passes review, reads as finished, and gets the advertising property rejected for
 * thin content some months later (FR-502). So the floor is asserted here, where it fails
 * the build instead.
 */

import { describe, expect, it } from 'vitest';

import { TOOL_IDS } from './ids.js';
import { TOOL_REGISTRY, findTool } from './tools.js';
import { en } from '../strings/en.js';
import type { StringId } from '../strings/ids.js';

describe('the tool registry', () => {
  it('holds exactly the registered identifiers, in both directions', () => {
    expect(TOOL_REGISTRY.map((entry) => entry.id)).toEqual([...TOOL_IDS]);
  });

  it('has unique identifiers and unique paths', () => {
    const ids = TOOL_REGISTRY.map((entry) => entry.id);
    const paths = TOOL_REGISTRY.map((entry) => entry.path);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(paths).size).toBe(paths.length);
  });

  // DC-02: flat at the domain root, not nested under a category path. A search-keyword
  // decision, so it is enforced rather than remembered.
  it.each(TOOL_REGISTRY)('$id sits flat at the domain root', (entry) => {
    expect(entry.path).toMatch(/^\/[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it.each(TOOL_REGISTRY)('$id accepts at least one format', (entry) => {
    expect(entry.acceptedFormats.length).toBeGreaterThan(0);
    expect(new Set(entry.acceptedFormats).size).toBe(entry.acceptedFormats.length);
  });

  it.each(TOOL_REGISTRY)('$id asks for a sensible minimum', (entry) => {
    expect(entry.minimumDocuments).toBeGreaterThanOrEqual(1);
    expect(Number.isSafeInteger(entry.minimumDocuments)).toBe(true);
  });

  it('finds a registered tool and refuses an unregistered one', () => {
    expect(findTool('merge-pdf')?.path).toBe('/merge-pdf');
    expect(findTool('split-pdf')?.path).toBe('/split-pdf');
    // A tool the specification lists and the registry does not: FR-103, not yet built.
    expect(findTool('remove-pages')).toBeUndefined();
    expect(findTool('')).toBeUndefined();
  });
});

/**
 * Every catalogue key a generated route reads.
 *
 * Listed rather than derived from the catalogue's own keys, because deriving would make
 * the test agree with whatever the catalogue happens to contain. The route template reads
 * these; if one is added to the template it is added here, and the tool that has not got
 * it fails.
 */
const CONTENT_SUFFIXES = [
  'title',
  'meta-description',
  'heading',
  'summary',
  'action',
  'steps.heading',
  'steps.1',
  'steps.2',
  'steps.3',
  'about.heading',
  'about.body',
  'privacy.heading',
  'privacy.body',
  'faq.heading',
  'faq.1.question',
  'faq.1.answer',
  'faq.2.question',
  'faq.2.answer',
  'faq.3.question',
  'faq.3.answer',
] as const;

const contentFor = (id: string, suffix: string): string => en[`tool.${id}.${suffix}` as StringId];

describe('route content', () => {
  it.each(TOOL_REGISTRY)('$id has every key a route reads, with words in it', (entry) => {
    for (const suffix of CONTENT_SUFFIXES) {
      const text = contentFor(entry.id, suffix);
      expect(text, `tool.${entry.id}.${suffix}`).toBeTypeOf('string');
      expect(text.trim().length, `tool.${entry.id}.${suffix}`).toBeGreaterThan(0);
    }
  });

  // FR-503. Both figures are where search results truncate, which is the only reason they
  // have a length at all: a title cut off mid-word is a title nobody clicks.
  it.each(TOOL_REGISTRY)('$id has a title that fits a search result', (entry) => {
    const title = contentFor(entry.id, 'title');
    expect(title.length).toBeGreaterThan(10);
    expect(title.length).toBeLessThanOrEqual(65);
  });

  it.each(TOOL_REGISTRY)('$id has a meta description that fits a search result', (entry) => {
    const description = contentFor(entry.id, 'meta-description');
    expect(description.length).toBeGreaterThan(70);
    expect(description.length).toBeLessThanOrEqual(165);
  });

  /**
   * FR-502: unique explanatory content of substance.
   *
   * A word count is a crude proxy and an honest one. It cannot judge whether the prose is
   * any good, but it does catch the failure this requirement exists to prevent, which is a
   * route shipped as a heading, a file picker and a button. The floor is set where an
   * advertising network's thin-content review starts rather than at an arbitrary round
   * number: the explanatory body, the steps, the privacy statement and three answered
   * questions together clear 150 words comfortably, and anything that does not has
   * something missing rather than something short.
   */
  it.each(TOOL_REGISTRY)('$id carries explanatory content of substance', (entry) => {
    const prose = [
      'summary',
      'steps.1',
      'steps.2',
      'steps.3',
      'about.body',
      'privacy.body',
      'faq.1.answer',
      'faq.2.answer',
      'faq.3.answer',
    ]
      .map((suffix) => contentFor(entry.id, suffix))
      .join(' ');

    expect(prose.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(150);
  });

  it.each(TOOL_REGISTRY)('$id states the privacy claim on the page, not only in a badge', (entry) => {
    // FR-100 is the differentiator and the reason the product exists. A route that does
    // not say so in words wastes it, and "not uploaded" in a small grey badge is not
    // saying so.
    expect(contentFor(entry.id, 'privacy.body').split(/\s+/).length).toBeGreaterThanOrEqual(30);
  });
});
