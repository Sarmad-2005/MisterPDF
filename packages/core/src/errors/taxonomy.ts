/**
 * The second and third renderings of an error: the stable machine-readable code for API
 * consumers (CI-08) and the analytics classification (FR-703).
 *
 * `Record<ErrorKind, ...>` is what guarantees every kind has both. Adding a kind without
 * giving it a code and a class is a compile error, not something a test has to notice.
 */

import type { ErrorKind } from './kinds.js';

/**
 * The code an API consumer matches on.
 *
 * **These never change once published.** CON-09 and CI-08 make a released code part of
 * the interface contract: a consumer has written `if (code === 'file_too_large')` against
 * it, and renaming it breaks their integration silently, since the comparison simply stops
 * matching. A kind that is withdrawn keeps its code reserved rather than reusing it.
 *
 * `codes.test.ts` pins every value literally. That test failing on a rename is the point
 * of it — it is not a change-detector to be updated, it is the contract refusing to move.
 */
export type ApiErrorCode =
  | 'invalid_input'
  | 'unsupported_format'
  | 'file_too_large'
  | 'password_required'
  | 'password_incorrect'
  | 'corrupt_document'
  | 'out_of_memory'
  | 'timeout'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'engine_failure'
  | 'network_failure'
  | 'unauthorized'
  | 'internal';

/**
 * The fixed failure taxonomy for analytics — FR-703.
 *
 * Coarser than `ErrorKind` on purpose. A one-to-one mapping would make this rendering
 * redundant; the question analytics answers is "what sort of thing went wrong", which is
 * what drives prioritisation. Whether the user's document was password-protected or the
 * password was wrong is one answer at this altitude.
 */
export type AnalyticsFailureClass =
  | 'user_input'
  | 'document_protected'
  | 'document_unreadable'
  | 'resource_exhausted'
  | 'processing_timeout'
  | 'limit_enforced'
  | 'engine_failure'
  | 'network_failure'
  | 'authorization'
  | 'internal';

export interface ErrorTaxonomyEntry {
  /** Stable machine-readable code (CI-08). Never changes once published. */
  readonly code: ApiErrorCode;
  /** Fixed analytics classification (FR-703). */
  readonly analytics: AnalyticsFailureClass;
  /**
   * Whether the same request, unchanged, could succeed on a later attempt. Drives whether
   * the interface offers a retry, and whether the programmatic interface suggests backoff.
   * A wrong password is not retryable; a saturated queue is.
   */
  readonly retryable: boolean;
}

export const ERROR_TAXONOMY: Readonly<Record<ErrorKind, ErrorTaxonomyEntry>> = Object.freeze({
  InvalidInput: { code: 'invalid_input', analytics: 'user_input', retryable: false },
  UnsupportedFormat: { code: 'unsupported_format', analytics: 'user_input', retryable: false },
  FileTooLarge: { code: 'file_too_large', analytics: 'user_input', retryable: false },
  PasswordRequired: {
    code: 'password_required',
    analytics: 'document_protected',
    retryable: false,
  },
  PasswordIncorrect: {
    code: 'password_incorrect',
    analytics: 'document_protected',
    retryable: false,
  },
  CorruptDocument: { code: 'corrupt_document', analytics: 'document_unreadable', retryable: false },
  OutOfMemory: { code: 'out_of_memory', analytics: 'resource_exhausted', retryable: false },
  Timeout: { code: 'timeout', analytics: 'processing_timeout', retryable: true },
  RateLimited: { code: 'rate_limited', analytics: 'limit_enforced', retryable: true },
  QuotaExceeded: { code: 'quota_exceeded', analytics: 'limit_enforced', retryable: false },
  EngineFailure: { code: 'engine_failure', analytics: 'engine_failure', retryable: true },
  NetworkFailure: { code: 'network_failure', analytics: 'network_failure', retryable: true },
  Unauthorized: { code: 'unauthorized', analytics: 'authorization', retryable: false },
  Internal: { code: 'internal', analytics: 'internal', retryable: true },
});
