/**
 * The one error shape, and the only way to make one.
 */

import type { ErrorDetail, ErrorKind } from './kinds.js';
import { ERROR_KINDS } from './kinds.js';
import type { Safe } from './forbidden.js';
import { ERROR_TAXONOMY } from './taxonomy.js';
import type { ApiErrorCode } from './taxonomy.js';

/**
 * A failure, as a value.
 *
 * A discriminated union rather than a generic interface, so that `switch (error.kind)`
 * narrows `error.detail` to that kind's shape with no cast.
 *
 * It is not an `Error`. `Error` carries a free-form `message` and a `stack`, and a
 * free-form string is exactly where a file name ends up — the constraint in `forbidden.ts`
 * would be defeated by the base class. Errors here are values that get returned and
 * rendered. Where one genuinely has to be thrown, `ToolErrorException` wraps it and sets
 * its `message` to the stable code, never to prose.
 */
export type ToolError = {
  [K in ErrorKind]: { readonly kind: K; readonly detail: ErrorDetail[K] };
}[ErrorKind];

/** The error shape for one specific kind. */
export type ToolErrorOf<K extends ErrorKind> = Extract<ToolError, { readonly kind: K }>;

/**
 * Build an error.
 *
 * The `detail: D & Safe<D>` parameter is what makes the SEC-11 and FR-720 constraint a
 * compile-time one. `D` is inferred from the argument because it appears bare in the
 * intersection; `Safe<D>` then resolves to `never` if that argument carries file content,
 * a file name, document metadata, or a bare `string` at any depth, and the call does not
 * compile.
 *
 * This catches the case the fixed detail shapes alone do not. An object literal with an
 * extra `buffer` property is already rejected by TypeScript's excess property check — but
 * excess property checks only fire on literals, so a pre-built variable with the same
 * extra property is structurally assignable and would otherwise pass.
 */
export function createError<K extends ErrorKind, D extends ErrorDetail[K]>(
  kind: K,
  detail: D & Safe<D>,
): ToolErrorOf<K> {
  return Object.freeze({ kind, detail }) as ToolErrorOf<K>;
}

/** Is this one of ours? */
export function isToolError(value: unknown): value is ToolError {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { readonly kind?: unknown; readonly detail?: unknown };
  return (
    typeof candidate.kind === 'string' &&
    (ERROR_KINDS as readonly string[]).includes(candidate.kind) &&
    typeof candidate.detail === 'object' &&
    candidate.detail !== null
  );
}

/**
 * A `ToolError` in throwable form, for the boundaries that require one.
 *
 * `message` is the stable API code and nothing else. That is not laziness: anything
 * read by a human belongs in the catalogue, and anything free-form is a place for a file
 * name to appear in a stack trace or an uncaught-exception log (SEC-11).
 */
export class ToolErrorException extends Error {
  readonly error: ToolError;
  readonly code: ApiErrorCode;

  constructor(error: ToolError) {
    const { code } = ERROR_TAXONOMY[error.kind];
    super(code);
    this.name = 'ToolErrorException';
    this.error = error;
    this.code = code;
  }
}

/** Throw a `ToolError`, for the boundaries that require throwing. */
export function throwToolError(error: ToolError): never {
  throw new ToolErrorException(error);
}
