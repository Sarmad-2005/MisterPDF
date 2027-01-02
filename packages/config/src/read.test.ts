/**
 * The failure paths. INV-4's value is that a misconfigured deployment stops at boot
 * instead of serving a site that times out every operation, so the cases worth testing
 * are the ones that must throw.
 *
 * `read.ts` is exercised directly rather than through `index.ts`, which builds and
 * validates eagerly at import: a module that throws while loading cannot be loaded twice
 * with different variables, and a suite that needs to re-import it per case ends up
 * testing the module registry rather than the validators.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { hostList, requiredChoiceList, requiredOrigin, requiredPositiveInteger } from './read.js';

const BOUNDS = { min: 1_000, max: 60_000 };
const NAME = 'MISTERPDF_TEST_VARIABLE';

function set(value: string | undefined): void {
  if (value === undefined) {
    delete process.env[NAME];
  } else {
    process.env[NAME] = value;
  }
}

afterEach(() => {
  set(undefined);
});

describe('requiredPositiveInteger', () => {
  it('reads a value within bounds', () => {
    set('10000');
    expect(requiredPositiveInteger(NAME, BOUNDS)).toBe(10_000);
  });

  it('throws when the variable is not set', () => {
    expect(() => requiredPositiveInteger(NAME, BOUNDS)).toThrow(/is not set/);
  });

  it.each([['   '], ['']])('treats whitespace-only value %j as not set', (value) => {
    set(value);
    expect(() => requiredPositiveInteger(NAME, BOUNDS)).toThrow(/is not set/);
  });

  it('trims surrounding whitespace rather than rejecting it', () => {
    set('  10000  ');
    expect(requiredPositiveInteger(NAME, BOUNDS)).toBe(10_000);
  });

  // The reason the pattern test exists. `parseInt` reads each of these as a plausible
  // wrong number, which is the failure INV-4 is least able to detect afterwards: a site
  // that boots, serves, and misbehaves at a limit nobody set.
  it.each([
    ['30abc', 'a trailing suffix'],
    ['1e3', 'exponent notation'],
    ['10_000', 'a digit separator'],
    ['10.5', 'a fraction'],
    ['-5', 'a negative'],
    ['0x10', 'hexadecimal'],
    [' 1 0 ', 'an internal space'],
  ])('rejects %j, which parseInt would silently accept (%s)', (value) => {
    set(value);
    expect(() => requiredPositiveInteger(NAME, BOUNDS)).toThrow(/whole number/);
  });

  it('rejects zero, which would fire a timer immediately', () => {
    set('0');
    expect(() => requiredPositiveInteger(NAME, BOUNDS)).toThrow(/whole number/);
  });

  it.each([
    ['999', 'below the minimum'],
    ['60001', 'above the maximum'],
  ])('rejects %j as %s', (value) => {
    set(value);
    expect(() => requiredPositiveInteger(NAME, BOUNDS)).toThrow(/must be between 1000 and 60000/);
  });

  it('rejects an integer too large to be exact', () => {
    set('9007199254740993');
    expect(() => requiredPositiveInteger(NAME, BOUNDS)).toThrow();
  });

  it('names the variable and points at the register, for an operator', () => {
    expect(() => requiredPositiveInteger(NAME, BOUNDS)).toThrow(
      new RegExp(`${NAME}.*\\.env\\.example`),
    );
  });

  // SEC-09: a variable can hold a credential, and a boot log is not a place for one. The
  // message says what was expected, never what was found.
  it('does not quote the offending value', () => {
    const secret = 'not-a-number-but-could-have-been-a-secret';
    set(secret);
    // Asserted by inspecting the message rather than with `toThrow`, which takes a string
    // as a substring to *find*. An asymmetric matcher passed there is not evaluated the
    // way it reads, so the negative case would pass whatever the message said.
    let message = '';
    try {
      requiredPositiveInteger(NAME, BOUNDS);
      expect.unreachable();
    } catch (thrown: unknown) {
      message = thrown instanceof Error ? thrown.message : String(thrown);
    }
    expect(message).toContain(NAME);
    expect(message).not.toContain(secret);
  });
});

describe('requiredOrigin', () => {
  it.each([
    ['https://misterpdf.com', 'https://misterpdf.com'],
    ['http://localhost:3000', 'http://localhost:3000'],
    // `new URL` normalises a bare origin to a trailing slash; route paths already begin
    // with one, so it is stripped here rather than at every concatenation.
    ['https://misterpdf.com/', 'https://misterpdf.com'],
  ])('accepts %j as %j', (value, expected) => {
    set(value);
    expect(requiredOrigin(NAME)).toBe(expected);
  });

  it('throws when the variable is not set', () => {
    expect(() => requiredOrigin(NAME)).toThrow(/is not set/);
  });

  it.each([['misterpdf.com'], ['//misterpdf.com'], ['not a url']])(
    'rejects %j, which is not absolute',
    (value) => {
      set(value);
      expect(() => requiredOrigin(NAME)).toThrow(/absolute URL/);
    },
  );

  it.each([['ftp://misterpdf.com'], ['file:///etc/hosts']])('rejects the scheme in %j', (value) => {
    set(value);
    expect(() => requiredOrigin(NAME)).toThrow(/http or https/);
  });

  // FR-503 and DC-03: a canonical URL built from an origin carrying a path disagrees with
  // the address the page is served at, and nothing fails visibly when it does.
  it.each([['https://misterpdf.com/tools'], ['https://misterpdf.com/?a=1'], ['https://m.com/#x']])(
    'rejects %j for carrying more than an origin',
    (value) => {
      set(value);
      expect(() => requiredOrigin(NAME)).toThrow(/origin only/);
    },
  );
});

// FR-208: the OCR languages. A deployment that drops Urdu must stop at boot, not serve a route
// that promises Urdu and reads it as noise.
describe('requiredChoiceList', () => {
  const LANGUAGES = { eng: 'english', urd: 'urdu' } as const;
  const read = (): readonly string[] => requiredChoiceList(NAME, LANGUAGES, ['eng', 'urd']);

  it.each([
    ['eng,urd', ['english', 'urdu']],
    [' urd , eng ', ['urdu', 'english']],
  ])('reads %j as %j, in the order given', (value, expected) => {
    set(value);
    expect(read()).toEqual(expected);
  });

  it('throws when the variable is not set', () => {
    expect(read).toThrow(/is not set/);
  });

  it.each([['eng,fra'], ['eng,,urd']])('rejects %j, which names something unknown', (value) => {
    set(value);
    expect(read).toThrow(/must be a list of: eng, urd/);
  });

  it('rejects a language named twice', () => {
    set('eng,urd,eng');
    expect(read).toThrow(/names eng twice/);
  });

  it('rejects a list missing a language the requirement fixes', () => {
    set('eng');
    expect(read).toThrow(/must include urd/);
  });
});

describe('hostList (SEC-06)', () => {
  it('reads an absent or empty list as no hosts at all', () => {
    set(undefined);
    expect(hostList(NAME)).toEqual([]);
    set('  ');
    expect(hostList(NAME)).toEqual([]);
  });

  it('reads names and addresses, lower case, without a trailing dot or a repeat', () => {
    set('Example.com., cdn.example.com,example.com,93.184.216.34,[2606:4700::1111]'); // config-exempt: SEC-06 test case, an allowlist entry the reader is asserted to accept
    expect(hostList(NAME)).toEqual(['example.com', 'cdn.example.com', '93.184.216.34', '[2606:4700::1111]']); // config-exempt: SEC-06 test case, an allowlist entry the reader is asserted to accept
  });

  it.each([
    ['a wildcard', '*.example.com', /wildcards are not allowed/],
    ['a scheme', 'https://example.com', /no scheme, port or path/],
    ['a port', 'example.com:8080', /no scheme, port or path/],
    ['a path', 'example.com/reports', /no scheme, port or path/],
    ['an empty entry', 'example.com,,other.example', /none empty/],
    ['a space inside a name', 'exa mple.com', /no scheme, port or path/],
  ])('refuses %s', (_case, value, message) => {
    set(value);
    expect(() => hostList(NAME)).toThrow(message);
  });

  it('does not quote the value it refused', () => {
    set('https://secret.example');
    expect(() => hostList(NAME)).toThrow(/^(?!.*secret)/);
  });
});
