/**
 * One error of every kind, for the tests.
 *
 * `Record<ErrorKind, ToolError>` is the point of the file: a kind added without a fixture
 * does not compile, so "every kind renders in all three forms" cannot quietly become
 * "every kind someone remembered to test".
 *
 * It sits in `src` rather than next to a single test because more than one test needs it,
 * and because it is built with `createError`, which means the fixtures are themselves a
 * standing assertion that every kind is constructible under the type constraint.
 */

import { createError } from './create.js';
import type { ToolError } from './create.js';
import type { ErrorKind } from './kinds.js';

export const ERROR_FIXTURES: Readonly<Record<ErrorKind, ToolError>> = Object.freeze({
  InvalidInput: createError('InvalidInput', { expectation: 'page-range' }),
  UnsupportedFormat: createError('UnsupportedFormat', {
    detected: 'png',
    accepted: ['pdf', 'docx', 'xlsx'],
  }),
  FileTooLarge: createError('FileTooLarge', {
    limitBytes: 25_000_000,
    actualBytes: 41_500_000,
  }),
  PasswordRequired: createError('PasswordRequired', {}),
  PasswordIncorrect: createError('PasswordIncorrect', {}),
  CorruptDocument: createError('CorruptDocument', { stage: 'cross-reference-table' }),
  OutOfMemory: createError('OutOfMemory', { stage: 'process' }),
  Timeout: createError('Timeout', { limitMs: 120_000 }),
  RateLimited: createError('RateLimited', { scope: 'ip-address', retryAfterSeconds: 45 }),
  QuotaExceeded: createError('QuotaExceeded', { scope: 'anonymous-daily' }),
  EngineFailure: createError('EngineFailure', {
    capability: 'office-conversion',
    exitCode: 134,
  }),
  NetworkFailure: createError('NetworkFailure', { phase: 'upload' }),
  Unauthorized: createError('Unauthorized', { reason: 'entitlement-required' }),
  Internal: createError('Internal', {}),
});

/**
 * Additional fixtures for the branches a single example per kind does not reach: the
 * alternate catalogue entry, the alternate plural form, the alternate scope.
 */
export const ERROR_BRANCH_FIXTURES: readonly ToolError[] = Object.freeze([
  // Unidentifiable file: takes the `cause-unknown` entry instead of `cause`.
  createError('UnsupportedFormat', { detected: 'unknown', accepted: ['pdf'] }),
  // The right format with the wrong contents: each feature takes its own cause entry.
  createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' }),
  createError('UnsupportedFormat', {
    detected: 'pdf',
    accepted: ['pdf'],
    feature: 'no-form-fields',
  }),
  createError('UnsupportedFormat', {
    detected: 'pdf',
    accepted: ['pdf'],
    feature: 'no-text-layer',
  }),
  // SEC-04 and SEC-05: what upload inspection refuses on the server tier.
  createError('UnsupportedFormat', { detected: 'docx', accepted: ['docx'], feature: 'expands-beyond-limit' }),
  createError('UnsupportedFormat', { detected: 'docx', accepted: ['docx'], feature: 'nesting-too-deep' }),
  createError('UnsupportedFormat', {
    detected: 'docx',
    accepted: ['docx'],
    feature: 'document-type-declaration',
  }),
  // FR-208: what OCR PDF refuses.
  createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'no-scanned-pages' }),
  createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'unreadable-scan' }),
  // FR-205: what a conversion from PDF to an office format refuses.
  createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'scanned-document' }),
  // FR-203: what PDF to Excel refuses.
  createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' }),
  createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'no-tables' }),
  // Single accepted format: exercises the list formatter's one-item path.
  createError('UnsupportedFormat', { detected: 'zip', accepted: ['pdf'] }),
  // Under two minutes: seconds rather than minutes.
  createError('Timeout', { limitMs: 30_000 }),
  // Exactly one second: the singular unit.
  createError('RateLimited', { scope: 'api-key', retryAfterSeconds: 1 }),
  // An account-scoped quota: the account action rather than the anonymous one.
  createError('QuotaExceeded', { scope: 'subscription' }),
  // Every reason for refusing access has its own pair of catalogue entries.
  createError('Unauthorized', { reason: 'missing-credentials' }),
  createError('Unauthorized', { reason: 'invalid-credentials' }),
  createError('Unauthorized', { reason: 'email-unverified' }),
  createError('Unauthorized', { reason: 'role-forbidden' }),
  // An engine that failed without an exit code, e.g. killed by the timeout reaper.
  createError('EngineFailure', { capability: 'ocr', exitCode: null }),
  // An adapter that refused to start its engine: its own cause, and the set-up action.
  createError('EngineFailure', {
    capability: 'html-render',
    exitCode: null,
    refusal: 'unsandboxed-outside-container',
  }),
]);
