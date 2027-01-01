/**
 * The string catalogue — UI-11, MNT-04.
 *
 * Completeness is already a compile-time property: `StringCatalogue` is
 * `Record<StringId, string>`, so a catalogue missing a key does not build. What these
 * tests cover is the part types cannot see — that the English text is usable, that every
 * entry is reachable, and that nothing in it carries a technical code.
 */

import { describe, expect, it } from 'vitest';

import { en } from './en.js';
import { formatDuration, formatList, formatMegabytes, interpolate, renderString } from './format.js';
import { ERROR_BRANCH_FIXTURES, ERROR_FIXTURES } from '../errors/fixtures.js';
import { ERROR_KINDS } from '../errors/kinds.js';
import { renderUserMessage } from '../errors/render.js';
import { TOKEN_NAMES } from '../layout/tokens.js';

const entries = Object.entries(en);

describe('the English catalogue', () => {
  it('has no empty entries', () => {
    for (const [id, text] of entries) {
      expect(text.length, id).toBeGreaterThan(0);
    }
  });

  it('carries no error codes or identifiers in user-facing text', () => {
    // UI-10. The separators are punctuation by design, so they are exempt from the
    // sentence checks but still must not contain an identifier.
    for (const [id, text] of entries) {
      expect(text, id).not.toMatch(/\berror\.[a-z-]+/);
      expect(text, id).not.toMatch(/\b[a-z]+_[a-z]+\b/);
    }
  });

  // Two producers, so two sets. The error renderer computes its own parameters from a
  // ToolError's detail and callers supply none, which is why that half can be checked
  // exhaustively. Interface and route copy is rendered by components, which supply the
  // rest. Checking both against one merged set would let a typo in an error template be
  // satisfied by a parameter only a component passes.
  const RENDERER_PARAMS = ['expectation', 'detected', 'accepted', 'limit', 'actual', 'wait', 'phase', 'value'];
  const COMPONENT_PARAMS = [
    'count',
    'position',
    'completed',
    'total',
    'limit',
    // The overlay positioner's own readouts (FR-107 to FR-110). The value is inside the
    // sentence rather than beside it in the markup, because a language that writes the unit
    // before the number cannot be translated by a catalogue that owns only the label.
    'percent',
    'degrees',
    // The token help beside FR-110's text boxes. The component supplies the token's own
    // spelling from `TOKEN_NAMES`, so a translator cannot mistype `{n}` into a token the
    // expander does not know — see `HeaderFooterUiStringId`.
    'token',
    // FR-112's size estimate. The component formats the byte count — a unit, a thousands
    // separator and a rounding, all of which are the locale's business rather than the
    // catalogue's — and interpolates the finished string, so the sentence around it can put
    // the figure wherever the language needs it.
    'size',
    // FR-119's heading over each page's fields. One-based, supplied by the component from the
    // zero-based index every page API speaks, so the off-by-one lives in one place.
    'page',
    // FR-203's sheet names: which table on its page a sheet holds, counted by the worker that
    // names the sheets, beside `page`.
    'table',
    // FR-125's report summary. Counts of words, supplied by the tool, which receives the
    // template as an option because the report is its output (see `compare-pdf/report.ts`).
    'removed',
    'added',
    // A server-tier route's upload limit, which the route reads from configuration and formats
    // (FR-221), and the formats line of upload intake, built from the registry entry's list.
    'uploadLimit',
    'formats',
  ];

  it('uses only placeholders the error renderer supplies', () => {
    const known = new Set(RENDERER_PARAMS);
    for (const [id, text] of entries) {
      if (!id.startsWith('error.') && !id.startsWith('label.') && !id.startsWith('unit.')) continue;
      for (const match of text.matchAll(/\{(\w+)\}/g)) {
        expect(known, `${id} uses {${match[1]}}`).toContain(match[1]);
      }
    }
  });

  it('uses only placeholders a component supplies', () => {
    const known = new Set(COMPONENT_PARAMS);
    for (const [id, text] of entries) {
      const componentPrefixes = ['tool.', 'selection.', 'progress.', 'result.', 'split.', 'overlay.'];
      if (!componentPrefixes.some((prefix) => id.startsWith(prefix))) continue;
      // A template is not rendered by a component at all — see the block below.
      if (id.endsWith('.template')) continue;
      for (const match of text.matchAll(/\{(\w+)\}/g)) {
        expect(known, `${id} uses {${match[1]}}`).toContain(match[1]);
      }
    }
  });

  /**
   * The third producer — FR-108, FR-110.
   *
   * A `.template` entry is not rendered by anything in the interface. It is handed to a tool,
   * which substitutes its tokens and draws the result **into the user's document** — which is
   * why the words live in the catalogue at all: a tool that assembled "Page 3 of 10" itself
   * would have baked English into every output file, in the one place no translation could
   * reach (UI-11).
   *
   * So a template's placeholders are checked against the token list rather than against the
   * component parameters, and the check that matters is the one `expandTokens` makes: a
   * template whose token the expander does not know is drawn onto somebody's page with the
   * braces still in it.
   */
  it('uses only tokens a tool substitutes, in the templates it draws', () => {
    const templates = entries.filter(([id]) => id.endsWith('.template'));
    expect(templates.length).toBeGreaterThan(0);
    for (const [id, text] of templates) {
      for (const match of text.matchAll(/\{(\w+)\}/g)) {
        expect(TOKEN_NAMES as readonly string[], `${id} uses {${match[1]}}`).toContain(match[1]);
      }
    }
  });

  it('is reachable: every error entry is used by some fixture', () => {
    // A catalogue entry nothing renders is either a dead string or, worse, a branch the
    // renderer forgot. Both are caught by rendering every fixture and checking that each
    // error entry's text turns up.
    const rendered = [...ERROR_KINDS.map((kind) => ERROR_FIXTURES[kind]), ...ERROR_BRANCH_FIXTURES]
      .map((error) => renderUserMessage(error, en))
      .join('\n');

    for (const [id, template] of entries) {
      if (!id.startsWith('error.')) continue;
      // Compare on the literal prefix before the first placeholder, since the rest is
      // substituted at render time.
      const literalPrefix = (template.split('{')[0] ?? '').trim();
      if (literalPrefix.length === 0) continue;
      expect(rendered, `${id} is never rendered`).toContain(literalPrefix);
    }
  });
});

describe('interpolation', () => {
  it('substitutes named parameters', () => {
    expect(interpolate('Wait {wait} and try again.', { wait: '30 seconds' })).toBe(
      'Wait 30 seconds and try again.',
    );
  });

  it('leaves an unmatched placeholder visible rather than blanking it', () => {
    // A visible `{limit}` is a bug someone reports. A silently empty one reads as prose
    // and ships.
    expect(interpolate('Larger than the {limit} we accept.')).toBe(
      'Larger than the {limit} we accept.',
    );
  });

  it('substitutes the same parameter more than once', () => {
    expect(interpolate('{value} of {value}', { value: 2 })).toBe('2 of 2');
  });

  it('resolves an identifier from the catalogue', () => {
    expect(renderString(en, 'unit.megabytes', { value: 25 })).toBe('25 MB');
  });
});

describe('quantities', () => {
  it('rounds a byte count up to whole megabytes', () => {
    // Rounding down would show a 26,214,400-byte file as "25 MB" beside a "25 MB" limit,
    // which reads as a contradiction.
    expect(formatMegabytes(en, 25_000_000)).toBe('25 MB');
    expect(formatMegabytes(en, 26_214_400)).toBe('27 MB');
    expect(formatMegabytes(en, 1)).toBe('1 MB');
    expect(formatMegabytes(en, 0)).toBe('1 MB');
  });

  it('chooses seconds or minutes by what reads better', () => {
    expect(formatDuration(en, 1_000)).toBe('1 second');
    expect(formatDuration(en, 30_000)).toBe('30 seconds');
    expect(formatDuration(en, 119_000)).toBe('119 seconds');
    expect(formatDuration(en, 120_000)).toBe('2 minutes');
  });

  it('rounds a duration up, so a wait is never understated', () => {
    // "Wait 1 minute" for a 90-second limit sends the user back early.
    expect(formatDuration(en, 90_000)).toBe('90 seconds');
    expect(formatDuration(en, 150_000)).toBe('3 minutes');
    expect(formatDuration(en, 1)).toBe('1 second');
  });
});

describe('lists', () => {
  it('joins with the catalogue separators', () => {
    expect(formatList(en, ['PDF', 'Word (.docx)', 'Excel (.xlsx)'])).toBe(
      'PDF, Word (.docx) or Excel (.xlsx)',
    );
  });

  it('handles one item and none', () => {
    expect(formatList(en, ['PDF'])).toBe('PDF');
    expect(formatList(en, [])).toBe('');
  });
});
