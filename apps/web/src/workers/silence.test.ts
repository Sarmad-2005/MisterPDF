/**
 * INV-6 and FR-720: a dependency does not get to write the user's document to a log.
 *
 * pdf-lib's parser calls `console.warn` with values read out of the file — a number it could
 * not fit, a stream type it did not recognise — and a console line is one error-reporting SDK
 * away from being a network request carrying a fragment of someone's document.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { silenceThirdPartyLogging } from './silence.js';

/** A stand-in console, so the assertions are about an object and not the test runner's own output. */
function fakeConsole() {
  return {
    log: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    trace: vi.fn(),
    error: vi.fn(),
  };
}

describe('silencing third-party logging', () => {
  it.each(['log', 'info', 'debug', 'warn', 'trace'] as const)(
    'stops console.%s reaching anything',
    (method) => {
      const target = fakeConsole();
      const original = target[method];

      silenceThirdPartyLogging(target);
      target[method]('Parsed number that is too large for some PDF readers: 999999999999');

      expect(original).not.toHaveBeenCalled();
    },
  );

  it('leaves console.error alone', () => {
    // pdf-lib does not use it, and a genuine crash should still be visible to whoever is
    // looking. Silencing everything would be hiding our own problems to solve one we do not
    // have.
    const target = fakeConsole();
    const original = target.error;

    silenceThirdPartyLogging(target);
    target.error('something genuinely broke');

    expect(original).toHaveBeenCalledOnce();
  });

  it('is safe to apply twice', () => {
    const target = fakeConsole();
    silenceThirdPartyLogging(target);
    silenceThirdPartyLogging(target);
    expect(() => target.warn('x')).not.toThrow();
  });

  it('is applied before the engine is reachable', () => {
    // Ordering, in the one file where it matters: the silencer has to run before the module
    // that parses documents can log anything. Asserted on the source, because the effect is a
    // module-load side effect that a test cannot observe after the fact.
    const entry = new URL('./merge-pdf.worker.ts', import.meta.url);
    const source = readFileSync(fileURLToPath(entry), 'utf8');
    const silenceCall = source.indexOf('silenceThirdPartyLogging()');
    const serveCall = source.indexOf('serveToolModule(');
    expect(silenceCall).toBeGreaterThan(-1);
    expect(serveCall).toBeGreaterThan(silenceCall);
  });
});
