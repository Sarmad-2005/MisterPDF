/**
 * Every error kind renders in all three forms.
 */

import { describe, expect, it } from 'vitest';

import { ERROR_BRANCH_FIXTURES, ERROR_FIXTURES } from './fixtures.js';
import { ERROR_KINDS } from './kinds.js';
import type { ErrorKind } from './kinds.js';
import { ERROR_TAXONOMY } from './taxonomy.js';
import {
  isRetryable,
  renderUserMessage,
  renderUserMessageParts,
  toAnalyticsClass,
  toAnalyticsEvent,
  toApiCode,
  toApiPayload,
} from './render.js';
import { en } from '../strings/en.js';

const everyFixture = [...ERROR_KINDS.map((kind) => ERROR_FIXTURES[kind]), ...ERROR_BRANCH_FIXTURES];

describe('the taxonomy is complete', () => {
  it('has a fixture for every kind', () => {
    expect(Object.keys(ERROR_FIXTURES).sort()).toEqual([...ERROR_KINDS].sort());
  });

  it('has a code and an analytics class for every kind', () => {
    expect(Object.keys(ERROR_TAXONOMY).sort()).toEqual([...ERROR_KINDS].sort());
  });

  it('gives every kind a distinct code', () => {
    const codes = ERROR_KINDS.map((kind) => ERROR_TAXONOMY[kind].code);
    expect(new Set(codes).size).toBe(ERROR_KINDS.length);
  });
});

describe.each(ERROR_KINDS)('%s renders in all three forms', (kind: ErrorKind) => {
  const error = ERROR_FIXTURES[kind];

  it('renders a user-facing message', () => {
    const message = renderUserMessage(error, en);
    expect(message.length).toBeGreaterThan(0);
    expect(message.trim()).toBe(message);
  });

  it('renders a stable API code', () => {
    expect(toApiCode(error)).toBe(ERROR_TAXONOMY[kind].code);
  });

  it('renders an analytics classification', () => {
    expect(toAnalyticsClass(error)).toBe(ERROR_TAXONOMY[kind].analytics);
    expect(toAnalyticsEvent(error)).toEqual({
      kind,
      failureClass: ERROR_TAXONOMY[kind].analytics,
    });
  });
});

describe('the user-facing message (UI-10)', () => {
  it('states both a cause and a corrective action, for every fixture', () => {
    for (const error of everyFixture) {
      const { cause, action } = renderUserMessageParts(error, en);
      expect(cause.length, `${error.kind} cause`).toBeGreaterThan(0);
      expect(action.length, `${error.kind} action`).toBeGreaterThan(0);
      expect(renderUserMessage(error, en)).toBe(`${cause} ${action}`);
    }
  });

  it('leaves no placeholder unsubstituted', () => {
    for (const error of everyFixture) {
      expect(renderUserMessage(error, en), `${error.kind}`).not.toMatch(/\{\w+\}/);
    }
  });

  it('carries no error code or identifier', () => {
    // UI-10: no technical codes in the interface. The API code, the kind and the
    // analytics class must not appear in anything the user reads.
    for (const error of everyFixture) {
      const message = renderUserMessage(error, en);
      expect(message, `${error.kind}`).not.toContain(toApiCode(error));
      expect(message, `${error.kind}`).not.toContain(error.kind);
      expect(message, `${error.kind}`).not.toContain(toAnalyticsClass(error));
      // Nor a dotted catalogue identifier that failed to resolve.
      expect(message, `${error.kind}`).not.toMatch(/\berror\.[a-z-]+\./);
    }
  });

  it('reads as sentences', () => {
    for (const error of everyFixture) {
      const message = renderUserMessage(error, en);
      expect(message, `${error.kind}`).toMatch(/^[A-Z]/);
      expect(message, `${error.kind}`).toMatch(/[.!?]$/);
      // No double spaces from an empty substitution landing mid-sentence.
      expect(message, `${error.kind}`).not.toMatch(/ {2}/);
    }
  });

  it('denies, rather than implies, any ability to recover a password', () => {
    // FR-117 and LEG-04: the user must supply the real password and be authorized to
    // remove the protection. The message has to close that door explicitly, because a
    // bare "wrong password" invites the user to keep guessing at a lock we will not pick.
    const message = renderUserMessage(ERROR_FIXTURES['PasswordIncorrect'], en).toLowerCase();

    // The denial is present.
    expect(message).toMatch(/\bno way to (recover|bypass)/);

    // And nothing offers to do it anyway. These are the phrasings that would: a claim of
    // capability, rather than the word "recover" in a sentence that refuses it.
    expect(message).not.toMatch(/\bwe can (recover|crack|unlock|bypass|remove)/);
    expect(message).not.toMatch(/\b(try|guess) (a different|another) password/);
    expect(message).not.toMatch(/\b(crack|brute[- ]force)\b/);
  });

  it('states the limit it enforced', () => {
    // FR-221 requires the limit to be in the message, not just the fact of rejection.
    expect(renderUserMessage(ERROR_FIXTURES['FileTooLarge'], en)).toContain('25 MB');
    expect(renderUserMessage(ERROR_FIXTURES['Timeout'], en)).toContain('2 minutes');
  });

  it('uses singular units for a quantity of one', () => {
    const oneSecond = ERROR_BRANCH_FIXTURES.find(
      (error) => error.kind === 'RateLimited' && error.detail.retryAfterSeconds === 1,
    );
    expect(oneSecond).toBeDefined();
    if (oneSecond === undefined) return;
    const message = renderUserMessage(oneSecond, en);
    expect(message).toContain('1 second');
    expect(message).not.toContain('1 seconds');
  });

  it('names every accepted format when rejecting one', () => {
    const message = renderUserMessage(ERROR_FIXTURES['UnsupportedFormat'], en);
    expect(message).toContain('PDF');
    expect(message).toContain('Word (.docx)');
    expect(message).toContain('Excel (.xlsx)');
    expect(message).toContain(' or ');
  });

  it('says so plainly when it could not identify the file at all', () => {
    const unknown = ERROR_BRANCH_FIXTURES.find(
      (error) => error.kind === 'UnsupportedFormat' && error.detail.detected === 'unknown',
    );
    expect(unknown).toBeDefined();
    if (unknown === undefined) return;
    // The `unknown` branch takes a different catalogue entry, so the message must not
    // read "can't work with  files" with a hole where the format name would be.
    expect(renderUserMessage(unknown, en)).toContain("couldn't tell what kind of file");
  });

  it('does not tell someone their PDF is not a PDF when the problem is inside it', () => {
    const featured = ERROR_BRANCH_FIXTURES.filter(
      (error) => error.kind === 'UnsupportedFormat' && error.detail.feature !== undefined,
    );
    // One fixture per feature, so a value added to the union without a fixture shows here.
    expect(featured).toHaveLength(11);
    const messages = featured.map((error) => renderUserMessage(error, en));
    for (const message of messages) {
      // The contradiction the variant exists to avoid: "can't work with PDF files … PDF".
      expect(message).not.toContain('PDF files');
      expect(message).not.toContain('Upload one of these instead');
      expect(message).toContain('Choose a different document.');
    }
    expect(messages[0]).toContain('XFA form');
    expect(messages[1]).toContain("doesn't have any form fields");
    expect(messages[2]).toContain('no text in it to read');
    expect(messages[3]).toContain('unpacks to far more data');
    expect(messages[4]).toContain('too many layers nested');
    expect(messages[5]).toContain('a kind of declaration');
    expect(messages[6]).toContain('None of the pages in this PDF is a scan');
    expect(messages[7]).toContain('pictures in them');
    expect(messages[8]).toContain('OCR PDF first');
    expect(messages[9]).toContain('Split PDF');
    expect(messages[10]).toContain("didn't find any tables");
  });
});

describe('the API rendering (CI-08)', () => {
  it('returns a stable code alongside a human-readable message', () => {
    for (const error of everyFixture) {
      const payload = toApiPayload(error, en);
      expect(payload.code).toBe(ERROR_TAXONOMY[error.kind].code);
      expect(payload.message).toBe(renderUserMessage(error, en));
      expect(payload.retryable).toBe(isRetryable(error));
      expect(payload.detail).toEqual(error.detail);
    }
  });

  it('marks a wrong password as not retryable and a saturated queue as retryable', () => {
    expect(isRetryable(ERROR_FIXTURES['PasswordIncorrect'])).toBe(false);
    expect(isRetryable(ERROR_FIXTURES['Timeout'])).toBe(true);
    expect(isRetryable(ERROR_FIXTURES['RateLimited'])).toBe(true);
    expect(isRetryable(ERROR_FIXTURES['QuotaExceeded'])).toBe(false);
  });
});

describe('the analytics rendering (FR-703)', () => {
  it('classifies every kind into the fixed taxonomy', () => {
    const classes = new Set(ERROR_KINDS.map((kind) => toAnalyticsClass(ERROR_FIXTURES[kind])));
    // Coarser than the kinds: the classification is meant to group, not to mirror.
    expect(classes.size).toBeLessThan(ERROR_KINDS.length);
    expect(classes.size).toBeGreaterThan(1);
  });

  it('keeps free-tier and paid-tier limits distinguishable', () => {
    // FR-715. Both classify as limit_enforced, so the kind and scope are what separate
    // them — the event must not collapse that distinction.
    const anonymous = ERROR_FIXTURES['QuotaExceeded'];
    const subscription = ERROR_BRANCH_FIXTURES.find(
      (error) => error.kind === 'QuotaExceeded' && error.detail.scope === 'subscription',
    );
    expect(subscription).toBeDefined();
    if (subscription === undefined) return;
    expect(renderUserMessage(anonymous, en)).not.toBe(renderUserMessage(subscription, en));
  });
});
