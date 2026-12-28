/**
 * LEG-04 is on the screen, not only in the page copy — FR-117.
 *
 * LEG-04: "Unlock PDF (FR-117) shall state that the user must supply the document password and
 * must be authorized to remove protection." The generated route carries that in its explanatory
 * content already, and `unlock-pdf.test.ts` asserts the catalogue says what the requirement
 * asks. Neither of those covers the person who scrolled past the prose to the form, which is
 * most people — so the island renders both statements beside the field, and this is what fails
 * if they are ever taken out.
 *
 * ## Why this reads the source rather than rendering the component
 *
 * The same reason `routes.test.ts` reads `.astro` files: rendering a Preact island here would
 * need a DOM, and standing one up would make this test pass on markup that does not build.
 * What is being asserted is which catalogue keys the component names and that it names them
 * unconditionally — both of which are properties of the text of the file.
 *
 * It is a weaker check than a rendered one and the trade is explicit. What it reliably catches
 * is the failure that would actually happen: somebody tidying the island, moving a notice behind
 * a disclosure, or dropping it while rearranging the form.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, type StringId } from '@misterpdf/core';

const island = join(process.cwd(), 'apps/web/src/islands/UnlockPdfTool.tsx');

/** The source with its comments removed, as the other scans in this project do it. */
const codeOf = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const source = readFileSync(island, 'utf8');
const code = codeOf(source);

/** The two sentences LEG-04 is about. */
const NOTICES = [
  'tool.unlock-pdf.ui.authorisation',
  'tool.unlock-pdf.ui.no-recovery',
] as const satisfies readonly StringId[];

describe('the unlock island states what LEG-04 requires', () => {
  it('read the island, and the comment stripping left the code behind', () => {
    // Without both of these every assertion below is vacuously true.
    expect(source.length).toBeGreaterThan(500);
    expect(code).toContain('export function UnlockPdfTool');
  });

  it.each(NOTICES)('renders %s', (id) => {
    expect(code, id).toContain(`t('${id}')`);
  });

  it.each(NOTICES)('%s is a sentence worth reading', (id) => {
    // The catalogue's completeness type guarantees the key exists. This is the part it cannot
    // see: that the key holds a statement rather than a placeholder.
    expect(en[id].split(/\s+/).length, id).toBeGreaterThanOrEqual(15);
  });

  it('renders them unconditionally, not behind a chosen file or a disclosure', () => {
    // The failure this is really about. A notice rendered only once a file has been chosen is a
    // notice the person reads after deciding to do the thing it is warning them about, and one
    // behind a `<details>` is a notice nobody reads at all.
    for (const id of NOTICES) {
      const at = code.indexOf(`t('${id}')`);
      expect(at, id).toBeGreaterThan(-1);
      // No ternary, no `&&` guard and no optional chain on the line that renders it.
      const line = code.slice(code.lastIndexOf('\n', at) + 1, code.indexOf('\n', at));
      expect(line, id).not.toContain('?');
      expect(line, id).not.toContain('&&');
    }
    expect(code).not.toContain('<details');
  });

  it('puts them before the file picker', () => {
    // Order matters for a statement about whether somebody should be here at all.
    const picker = code.indexOf('<FileIntake');
    expect(picker).toBeGreaterThan(-1);
    for (const id of NOTICES) {
      expect(code.indexOf(`t('${id}')`), id).toBeLessThan(picker);
    }
  });

  it('offers nothing that looks like recovery', () => {
    // A tripwire rather than a boundary, and worth having on this route specifically: the
    // interface must not grow an affordance that implies a forgotten password is retrievable.
    // A word list, a suggestion, an attempt counter or a "try common passwords" control would
    // all arrive with one of these names on it.
    // The notice keys are removed first, because `tool.unlock-pdf.ui.no-recovery` is the island
    // saying the opposite of what this looks for and would match it.
    let rest = code;
    for (const id of NOTICES) rest = rest.split(id).join(' ');
    for (const forbidden of ['bruteforce', 'wordlist', 'dictionary', 'attempts', 'guess', 'crack', 'recover']) {
      expect(rest.toLowerCase(), forbidden).not.toContain(forbidden);
    }
  });
});
