/**
 * Reading an API refusal back into the taxonomy — CI-08, UI-10.
 *
 * Round trip first: every kind, and every branch a kind's rendering takes, survives
 * `toApiPayload` and comes back as the same error. Then the half that matters more, because a
 * payload comes over a network: anything malformed is `Internal`, never a half-built error
 * whose message renders with a hole in it.
 */

import { describe, expect, it } from 'vitest';

import { en } from '../strings/en.js';
import { errorFromApiPayload } from './decode.js';
import { ERROR_BRANCH_FIXTURES, ERROR_FIXTURES } from './fixtures.js';
import { renderUserMessage, toApiPayload } from './render.js';

const overTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('errorFromApiPayload', () => {
  it.each([...Object.values(ERROR_FIXTURES), ...ERROR_BRANCH_FIXTURES])(
    'reads back $kind exactly as it was sent',
    (error) => {
      expect(errorFromApiPayload(overTheWire(toApiPayload(error, en)))).toEqual(error);
    },
  );

  it.each([
    ['nothing', undefined],
    ['a string', 'file_too_large'],
    ['an unknown code', { code: 'teapot', detail: {} }],
    ['no detail', { code: 'file_too_large' }],
    ['an array for a detail', { code: 'internal', detail: [] }],
    ['a missing number', { code: 'file_too_large', detail: { limitBytes: 10 } }],
    ['a number as text', { code: 'file_too_large', detail: { limitBytes: '10', actualBytes: 20 } }],
    ['a negative number', { code: 'timeout', detail: { limitMs: -1 } }],
    ['an expectation the catalogue has no label for', { code: 'invalid_input', detail: { expectation: 'anything' } }],
    ['a format nobody has', { code: 'unsupported_format', detail: { detected: 'exe', accepted: ['pdf'] } }],
    ['an accepted list with a stranger in it', { code: 'unsupported_format', detail: { detected: 'pdf', accepted: ['docx', 'exe'] } }],
    ['an unknown feature', { code: 'unsupported_format', detail: { detected: 'pdf', accepted: ['pdf'], feature: 'macro' } }],
    ['an unknown refusal', { code: 'engine_failure', detail: { capability: 'ocr', exitCode: null, refusal: 'other' } }],
  ])('is Internal for %s', (_, payload) => {
    expect(errorFromApiPayload(payload)).toEqual({ kind: 'Internal', detail: {} });
  });

  it('ignores the message it was sent and renders its own', () => {
    const error = errorFromApiPayload({
      code: 'file_too_large',
      message: 'anything at all',
      detail: { limitBytes: 25_000_000, actualBytes: 30_000_000 },
    });
    expect(renderUserMessage(error, en)).not.toContain('anything at all');
    expect(renderUserMessage(error, en)).toContain('25');
  });

  it('drops fields the detail does not define', () => {
    const error = errorFromApiPayload({ code: 'timeout', detail: { limitMs: 120_000, name: 'report.docx' } });
    expect(error).toEqual({ kind: 'Timeout', detail: { limitMs: 120_000 } });
  });
});
