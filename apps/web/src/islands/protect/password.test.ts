/**
 * The island's copy of the password rule agrees with the tool's — FR-116, FR-501.
 *
 * `apps/web/src/islands/protect/password.ts` duplicates `passwordIsUsable` from
 * `packages/tools-client` because importing it would put 166KB of pdf-lib into this route's
 * page bundle and break FR-501 (the file's own heading sets out why). Deliberate duplication
 * is only safe while something notices the two copies diverging, and this is that something.
 *
 * A test may import both freely: it is not bundled, so the cost the island is avoiding does
 * not apply here. That asymmetry is the whole reason this arrangement works.
 *
 * The samples are chosen to fail if either copy drifts in any direction a one-line string
 * check can drift: the dash at the start, a dash elsewhere, the empty string, and the two
 * spellings of a long option.
 */

import { describe, expect, it } from 'vitest';

import { passwordIsUsable as toolRule } from '@misterpdf/tools-client';

import { passwordIsUsable as islandRule } from './password.js';

/** Every shape either copy could disagree about. */
const SAMPLES: readonly string[] = [
  '',
  '-',
  '-secret',
  '--secret',
  '---',
  'secret',
  'se-cret',
  'secret-',
  ' -secret',
  '\u2014secret',
  'héllo wörld',
  '12345',
];

describe('the island and the tool refuse the same passwords', () => {
  it('is comparing something, so an empty sample cannot pass', () => {
    expect(SAMPLES.length).toBeGreaterThan(5);
    // And the rule is not constant in either direction, which a trivially broken copy would be.
    expect(SAMPLES.some((sample) => toolRule(sample))).toBe(true);
    expect(SAMPLES.some((sample) => !toolRule(sample))).toBe(true);
  });

  it.each(SAMPLES)('agrees about %j', (sample) => {
    expect(islandRule(sample)).toBe(toolRule(sample));
  });

  it('refuses the shape the pinned engine cannot carry, and nothing else', () => {
    // Stated here as well as asserted against the tool, so that a change to *both* copies at
    // once still has to be argued for rather than slipping through as agreement.
    expect(islandRule('-secret')).toBe(false);
    expect(islandRule('se-cret')).toBe(true);
    // A leading space means the dash is no longer first, and the engine takes the token as is.
    expect(islandRule(' -secret')).toBe(true);
  });
});
