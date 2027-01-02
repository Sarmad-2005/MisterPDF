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

import { TOOL_CATEGORIES } from './categories.js';
import {
  TOOL_CONTENT_SUFFIXES,
  TOOL_UI_SUFFIXES,
  toolStringId,
  toolUiStringId,
  type ToolContentSuffix,
  type ToolUiSuffix,
} from './content.js';
import { TOOL_IDS, type RegisteredToolId } from './ids.js';
import { TOOL_REGISTRY, acceptedMediaTypes, duplicateSlugs, findTool, toolsInCategory } from './tools.js';
import { WITHHELD_TOOLS } from './withheld.js';
import { en } from '../strings/en.js';

describe('the tool registry', () => {
  it('holds exactly the registered identifiers, in both directions', () => {
    expect(TOOL_REGISTRY.map((entry) => entry.id)).toEqual([...TOOL_IDS]);
  });

  it('has unique identifiers and unique paths', () => {
    expect(duplicateSlugs(TOOL_REGISTRY)).toEqual([]);
  });

  /**
   * The same check, against a registry that is wrong.
   *
   * The assertion above can only ever pass: it says today's two entries are two entries, and
   * it would say the same thing about a registry whose duplicate detection had been deleted.
   * So the detection is exercised on input that has the defect, which is the only way "a test
   * fails if two tools share a slug" is a property of the code rather than of the data.
   */
  it('detects a shared slug and a shared path', () => {
    const [first] = TOOL_REGISTRY;
    expect(first).toBeDefined();
    if (first === undefined) return;

    expect(duplicateSlugs([first, first])).toEqual([first.id, first.path]);
    // Distinct ids, same path: two documents at one address, and the second quietly wins.
    expect(duplicateSlugs([first, { id: 'split-pdf', path: first.path }])).toEqual([first.path]);
    // And a registry that is merely incomplete is not a registry that is broken.
    expect(duplicateSlugs([])).toEqual([]);
  });

  it.each(TOOL_REGISTRY)('$id sits in a category the taxonomy knows', (entry) => {
    expect(TOOL_CATEGORIES).toContain(entry.category);
    // Grouping only, never an address: DC-02 keeps the route flat at the domain root.
    expect(entry.path).not.toContain(`/${entry.category}/`);
  });

  it('groups by category without losing or duplicating a tool', () => {
    const grouped = TOOL_CATEGORIES.flatMap((category) => toolsInCategory(category));
    expect(grouped.map((entry) => entry.id).sort()).toEqual(
      TOOL_REGISTRY.map((entry) => entry.id).sort(),
    );
    expect(toolsInCategory('assist')).toEqual([]);
  });

  it.each(TOOL_REGISTRY)('$id declares what it produces and what it is', (entry) => {
    expect(['one-document', 'many-documents']).toContain(entry.outputShape);
    // FR-503. A typo here is invisible until a search engine stops showing the rich result.
    expect(['WebApplication', 'SoftwareApplication']).toContain(entry.structuredDataType);
  });

  it.each(TOOL_REGISTRY)('$id advertises the media types its formats are declared as', (entry) => {
    // UI-02: the picker's filter. Derived from `acceptedFormats` rather than stored beside
    // it, so a tool cannot advertise a type it would refuse — the assertion is that the two
    // are the same list, not that both exist.
    const types = acceptedMediaTypes(entry);
    expect(types.length).toBeGreaterThan(0);
    expect(types.length).toBeLessThanOrEqual(entry.acceptedFormats.length);
    expect(new Set(types).size).toBe(types.length);
  });

  it('names every category, so an index heading cannot be blank', () => {
    // UI-11: a category label written into the index template is the one piece of navigation
    // that would never be translated. `StringCatalogue` makes presence a compile-time
    // property; this is the part the type cannot see, which is that the words are words.
    for (const category of TOOL_CATEGORIES) {
      expect(en[`category.${category}.name`].trim().length, category).toBeGreaterThan(2);
    }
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

  it.each(TOOL_REGISTRY)('$id declares a maximum it can honour — D-6', (entry) => {
    // Both halves of the input arity, and the pair has to be coherent: a route asking for at
    // least three documents and accepting at most two is a route nobody can use, and it would
    // present as an action button that never enables rather than as anything resembling a
    // bug in the registry.
    if (entry.maximumDocuments === 'unbounded') return;
    expect(Number.isSafeInteger(entry.maximumDocuments)).toBe(true);
    expect(entry.maximumDocuments).toBeGreaterThanOrEqual(entry.minimumDocuments);
  });

  it('declares the bound the tool used to hold alone', () => {
    // The specific gap D-6 named. "Split takes exactly one file" was expressible only as
    // `checkDocumentCount(sources, { min: 1, max: 1 })` inside the tool, so intake accepted a
    // drop of five and the island kept the first without a word.
    expect(findTool('split-pdf')?.maximumDocuments).toBe(1);
    // And merge's ceiling is bytes rather than files, which is a real answer and not a
    // forgotten one — the type makes saying so compulsory.
    expect(findTool('merge-pdf')?.maximumDocuments).toBe('unbounded');
  });

  it('finds a registered tool and refuses an unregistered one', () => {
    expect(findTool('merge-pdf')?.path).toBe('/merge-pdf');
    expect(findTool('split-pdf')?.path).toBe('/split-pdf');
    // A tool the specification lists and the registry does not: FR-209, withheld pending
    // OI-01. It used to be `remove-pages`, which Batch A built, then `crop-pdf`, which Batch B
    // did, then `jpg-to-pdf`, which Batch C did, then `compress-pdf`, which Batch F did, then
    // `pdf-to-word`, and then `html-to-pdf` — the replacement has to be a tool that is
    // genuinely still absent, or this asserts nothing.
    expect(findTool('pdf-to-pdfa')).toBeUndefined();
    expect(findTool('')).toBeUndefined();
  });
});

/**
 * FR-209, withheld pending OI-01 and recorded against its requirement as LIC-04 asks. A
 * withheld tool is not a tool: it must not have acquired an entry, an identifier or a path,
 * and what it waits on must still be what the record says.
 */
describe('withheld tools (LIC-04)', () => {
  it('records FR-209 as withheld pending OI-01, its engines excluded by LIC-03', () => {
    expect(WITHHELD_TOOLS).toEqual([
      {
        requirement: 'FR-209',
        slug: 'pdf-to-pdfa',
        pendingIssue: 'OI-01',
        excludedBy: 'LIC-03',
        excludedEngines: [
          { engine: 'Ghostscript', licence: 'AGPL-3.0' },
          { engine: 'MuPDF', licence: 'AGPL-3.0' },
        ],
      },
    ]);
  });

  // Which is also what keeps the slug free for the tool once OI-01 is closed.
  it.each(WITHHELD_TOOLS)('$slug has no registry entry, identifier or path', ({ slug }) => {
    expect(findTool(slug)).toBeUndefined();
    expect((TOOL_IDS as readonly string[]).includes(slug)).toBe(false);
    expect(TOOL_REGISTRY.map((tool) => tool.path)).not.toContain(`/${slug}`);
  });

  it('withholds each requirement once', () => {
    const requirements = WITHHELD_TOOLS.map((tool) => tool.requirement);
    expect(new Set(requirements).size).toBe(requirements.length);
  });
});

/**
 * Every catalogue key a generated route reads.
 *
 * `TOOL_CONTENT_SUFFIXES` from `content.ts`, which is the one statement of what a route
 * carries: the route template reads it, the `ToolContentStringId` union is built from it, and
 * this test iterates it. It used to be a hand-written list here with a comment explaining
 * that listing was deliberate — the worry being that deriving the list from the catalogue
 * would make the test agree with whatever the catalogue happened to contain. That worry was
 * right and this is not that: the suffix list is a declaration, and the catalogue is what has
 * to satisfy it.
 */
const contentFor = (id: RegisteredToolId, suffix: ToolContentSuffix): string =>
  en[toolStringId(id, suffix)];

describe('route content', () => {
  it.each(TOOL_REGISTRY)('$id has every key a route reads, with words in it', (entry) => {
    for (const suffix of TOOL_CONTENT_SUFFIXES) {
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
    const prose = (
      [
        'summary',
        'steps.1',
        'steps.2',
        'steps.3',
        'about.body',
        'privacy.body',
        'faq.1.answer',
        'faq.2.answer',
        'faq.3.answer',
      ] as const satisfies readonly ToolContentSuffix[]
    )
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

/**
 * Every catalogue key a *shared component* reads for one tool — D-16, UI-11.
 *
 * The same argument as `route content` above, one layer in. `TOOL_UI_SUFFIXES` is the
 * declaration of which interface words change with the operation, `StringCatalogue` makes
 * their presence a compile-time property, and this is the part the type cannot see: that the
 * words are there, that the two plural forms are actually two, and that a sentence promising
 * a count contains one.
 *
 * It matters more here than for page content, because the failure mode is quieter. A missing
 * heading on a route is visible to anyone who opens it. A plural form copied from the
 * singular shows "Split into 1 files" only to the user who split one page, on a phone, and
 * nobody reviewing the diff sees it at all.
 */
const uiCopyFor = (id: RegisteredToolId, suffix: ToolUiSuffix): string =>
  en[toolUiStringId(id, suffix)];

describe('interface copy', () => {
  it.each(TOOL_REGISTRY)('$id names the operation in every shared slot', (entry) => {
    for (const suffix of TOOL_UI_SUFFIXES) {
      const text = uiCopyFor(entry.id, suffix);
      expect(text, `tool.${entry.id}.ui.${suffix}`).toBeTypeOf('string');
      expect(text.trim().length, `tool.${entry.id}.ui.${suffix}`).toBeGreaterThan(0);
    }
  });

  /**
   * Both summaries take a count, and they are not the same sentence.
   *
   * The placeholder, because a summary that silently drops it tells the user nothing about
   * what happened; and the inequality, because two identical forms are what a plural
   * distinction looks like after somebody has copied one line and changed the key.
   */
  it.each(TOOL_REGISTRY)('$id has two distinct plural summaries, both counting', (entry) => {
    const one = uiCopyFor(entry.id, 'result.summary.one');
    const other = uiCopyFor(entry.id, 'result.summary.other');
    expect(one).toContain('{count}');
    expect(other).toContain('{count}');
    expect(one).not.toBe(other);
  });

  /**
   * The split that D-16 was raised about, asserted from the other side.
   *
   * `progress.stage.load` stays in the shared group and the other two stages do not. Reading
   * files is reading files; what is being done to the pages and what is being built are the
   * operation. If a later change moves `load` per tool, this fails and the reasoning in
   * `content.ts` has to be revisited rather than quietly inverted.
   */
  it('keeps the reading stage shared and the other two per tool', () => {
    expect(en['progress.stage.load'].trim().length).toBeGreaterThan(0);
    expect(TOOL_UI_SUFFIXES).toContain('progress.stage.process');
    expect(TOOL_UI_SUFFIXES).toContain('progress.stage.assemble');
    expect(TOOL_UI_SUFFIXES).not.toContain('progress.stage.load');
  });
});
