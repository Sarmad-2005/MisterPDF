/**
 * CI-08 and CON-09: a published API error code never changes.
 *
 * This test pins every code literally. It is not a change-detector to be regenerated when
 * it goes red — it is the interface contract refusing to move. A consumer has written
 * `if (error.code === 'file_too_large')` against these strings; renaming one does not
 * break their build, it silently stops matching, which is the worst way for an integration
 * to fail.
 *
 * If a code here needs to change, that is a new major version of the programmatic
 * interface (CI-06), with the previous version kept available for its published minimum
 * period (FR-607). It is not an edit to this file.
 *
 * A withdrawn kind keeps its code reserved rather than freeing it for reuse, the same way
 * the SRS retains withdrawn requirement identifiers.
 */

import { describe, expect, it } from 'vitest';

import { ERROR_TAXONOMY } from './taxonomy.js';
import type { ApiErrorCode } from './taxonomy.js';
import type { ErrorKind } from './kinds.js';
import { ERROR_KINDS } from './kinds.js';

/** The published contract. Frozen as of the first release of the taxonomy. */
const PUBLISHED_CODES: Readonly<Record<ErrorKind, ApiErrorCode>> = {
  InvalidInput: 'invalid_input',
  UnsupportedFormat: 'unsupported_format',
  FileTooLarge: 'file_too_large',
  PasswordRequired: 'password_required',
  PasswordIncorrect: 'password_incorrect',
  CorruptDocument: 'corrupt_document',
  OutOfMemory: 'out_of_memory',
  Timeout: 'timeout',
  RateLimited: 'rate_limited',
  QuotaExceeded: 'quota_exceeded',
  EngineFailure: 'engine_failure',
  NetworkFailure: 'network_failure',
  Unauthorized: 'unauthorized',
  Internal: 'internal',
};

describe('published API error codes', () => {
  it.each(ERROR_KINDS)('%s keeps its published code', (kind: ErrorKind) => {
    expect(ERROR_TAXONOMY[kind].code).toBe(PUBLISHED_CODES[kind]);
  });

  it('publishes a code for every kind and no others', () => {
    expect(Object.keys(PUBLISHED_CODES).sort()).toEqual([...ERROR_KINDS].sort());
  });

  it('keeps every code machine-readable', () => {
    // CI-08: a stable machine-readable code. Lower snake case, no spaces, no punctuation
    // a consumer would have to escape, and nothing that reads as prose.
    for (const kind of ERROR_KINDS) {
      expect(ERROR_TAXONOMY[kind].code).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
    }
  });

  it('never reuses a code between kinds', () => {
    const codes = ERROR_KINDS.map((kind) => ERROR_TAXONOMY[kind].code);
    expect(new Set(codes).size).toBe(codes.length);
  });
});
