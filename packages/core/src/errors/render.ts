/**
 * The three renderings of an error.
 *
 *   1. `renderUserMessage` — cause and corrective action, plain language, no codes (UI-10)
 *   2. `toApiCode`         — stable machine-readable code for API consumers (CI-08)
 *   3. `toAnalyticsClass`  — fixed analytics classification (FR-703)
 *
 * One error, three audiences, and no fourth place where a failure gets described. A tool
 * that wants to say something about a failure says it by choosing a kind.
 *
 * Every return type here is a `string`, an `ApiErrorCode` or an `AnalyticsFailureClass`.
 * None of them can be file content, which is the other half of why the renderings are
 * concentrated in one file: the set of things that come out of an error is small enough
 * to read in one sitting.
 */

import type { ToolError } from './create.js';
import type { ErrorKind } from './kinds.js';
import type { AnalyticsFailureClass, ApiErrorCode } from './taxonomy.js';
import { ERROR_TAXONOMY } from './taxonomy.js';
import type { StringCatalogue, StringId, StringParams } from '../strings/ids.js';
import { formatDuration, formatList, formatMegabytes, renderString } from '../strings/format.js';

/** Which catalogue entries a given error resolves to, and what goes into them. */
interface ResolvedMessage {
  readonly cause: StringId;
  readonly action: StringId;
  readonly params: StringParams;
}

/**
 * Pick the catalogue entries for an error and compute their parameters.
 *
 * A `switch` on the discriminant rather than a lookup table, because it narrows
 * `error.detail` to the right shape in each branch without a cast, and because the
 * `never` fallthrough at the end makes a newly added kind a compile error here. A kind
 * with a code and an analytics class but no words is not a kind that has been added.
 */
function resolveMessage(error: ToolError, catalogue: StringCatalogue): ResolvedMessage {
  switch (error.kind) {
    case 'InvalidInput':
      return {
        cause: 'error.invalid-input.cause',
        action: 'error.invalid-input.action',
        params: { expectation: catalogue[`label.input.${error.detail.expectation}`] },
      };

    case 'UnsupportedFormat': {
      const accepted = error.detail.accepted.map((format) => catalogue[`label.format.${format}`]);
      // The format was right and something inside the document was not. Naming the format
      // here would tell the person their PDF is not a PDF, so the feature gets its own
      // sentence and the format is not mentioned at all.
      if (error.detail.feature !== undefined) {
        return {
          cause: `error.unsupported-format.cause-feature.${error.detail.feature}`,
          action: 'error.unsupported-format.action-feature',
          params: { accepted: formatList(catalogue, accepted) },
        };
      }
      return {
        cause:
          error.detail.detected === 'unknown'
            ? 'error.unsupported-format.cause-unknown'
            : 'error.unsupported-format.cause',
        action: 'error.unsupported-format.action',
        params: {
          detected:
            error.detail.detected === 'unknown'
              ? ''
              : catalogue[`label.format.${error.detail.detected}`],
          accepted: formatList(catalogue, accepted),
        },
      };
    }

    case 'FileTooLarge':
      return {
        cause: 'error.file-too-large.cause',
        action: 'error.file-too-large.action',
        params: {
          limit: formatMegabytes(catalogue, error.detail.limitBytes),
          actual: formatMegabytes(catalogue, error.detail.actualBytes),
        },
      };

    case 'PasswordRequired':
      return {
        cause: 'error.password-required.cause',
        action: 'error.password-required.action',
        params: {},
      };

    case 'PasswordIncorrect':
      return {
        cause: 'error.password-incorrect.cause',
        action: 'error.password-incorrect.action',
        params: {},
      };

    case 'CorruptDocument':
      // The parse stage is recorded for diagnostics and classification, and deliberately
      // not shown: "the cross-reference table is damaged" tells this user nothing they
      // can act on (UI-10).
      return {
        cause: 'error.corrupt-document.cause',
        action: 'error.corrupt-document.action',
        params: {},
      };

    case 'OutOfMemory':
      return {
        cause: 'error.out-of-memory.cause',
        action: 'error.out-of-memory.action',
        params: {},
      };

    case 'Timeout':
      return {
        cause: 'error.timeout.cause',
        action: 'error.timeout.action',
        params: { limit: formatDuration(catalogue, error.detail.limitMs) },
      };

    case 'RateLimited':
      return {
        cause: 'error.rate-limited.cause',
        action: 'error.rate-limited.action',
        params: { wait: formatDuration(catalogue, error.detail.retryAfterSeconds * 1000) },
      };

    case 'QuotaExceeded':
      return {
        cause: 'error.quota-exceeded.cause',
        action:
          error.detail.scope === 'anonymous-daily'
            ? 'error.quota-exceeded.action-anonymous'
            : 'error.quota-exceeded.action-account',
        params: {},
      };

    case 'EngineFailure':
      // The capability and exit code are for the operator, not the user. Naming the engine
      // to a visitor who wanted a Word file is noise. A refusal is the exception: it is a
      // deployment that is wrong, never a document, and the message says exactly that.
      if (error.detail.refusal !== undefined) {
        return {
          cause: `error.engine-failure.cause.${error.detail.refusal}`,
          action: 'error.engine-failure.action-refused',
          params: {},
        };
      }
      return {
        cause: 'error.engine-failure.cause',
        action: 'error.engine-failure.action',
        params: {},
      };

    case 'NetworkFailure':
      return {
        cause: 'error.network-failure.cause',
        action: 'error.network-failure.action',
        params: { phase: catalogue[`label.network-phase.${error.detail.phase}`] },
      };

    case 'Unauthorized':
      return {
        cause: `error.unauthorized.cause.${error.detail.reason}`,
        action: `error.unauthorized.action.${error.detail.reason}`,
        params: {},
      };

    case 'Internal':
      return { cause: 'error.internal.cause', action: 'error.internal.action', params: {} };

    default: {
      const unhandled: never = error;
      throw new TypeError(`unhandled error kind: ${JSON.stringify(unhandled)}`);
    }
  }
}

/**
 * Rendering 1 — what the user reads (UI-10).
 *
 * Cause then action, as one piece of text. Both halves are mandatory: a cause with no
 * action is a dead end, and an action with no cause is a non-sequitur.
 *
 * Contains no code, no identifier and no number the user did not supply themselves.
 */
export function renderUserMessage(error: ToolError, catalogue: StringCatalogue): string {
  const { cause, action, params } = resolveMessage(error, catalogue);
  return `${renderString(catalogue, cause, params)} ${renderString(catalogue, action, params)}`;
}

/** The cause and the action separately, for interfaces that lay them out apart. */
export function renderUserMessageParts(
  error: ToolError,
  catalogue: StringCatalogue,
): { readonly cause: string; readonly action: string } {
  const { cause, action, params } = resolveMessage(error, catalogue);
  return Object.freeze({
    cause: renderString(catalogue, cause, params),
    action: renderString(catalogue, action, params),
  });
}

/** Rendering 2 — the stable code an API consumer matches on (CI-08). */
export function toApiCode(error: ToolError): ApiErrorCode {
  return ERROR_TAXONOMY[error.kind].code;
}

/** Rendering 3 — the fixed analytics classification (FR-703). */
export function toAnalyticsClass(error: ToolError): AnalyticsFailureClass {
  return ERROR_TAXONOMY[error.kind].analytics;
}

/** Whether the same request, unchanged, could succeed later. */
export function isRetryable(error: ToolError): boolean {
  return ERROR_TAXONOMY[error.kind].retryable;
}

/**
 * The programmatic response body — CI-08, which requires a stable machine-readable code
 * alongside any human-readable message.
 *
 * The detail is included because it is the part a consumer can act on programmatically:
 * the limit that was exceeded, the formats that are accepted, how long to wait. It is
 * safe to serialise for the same reason it was safe to construct.
 */
export function toApiPayload(
  error: ToolError,
  catalogue: StringCatalogue,
): {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly detail: ToolError['detail'];
} {
  return Object.freeze({
    code: toApiCode(error),
    message: renderUserMessage(error, catalogue),
    retryable: isRetryable(error),
    detail: error.detail,
  });
}

/**
 * The analytics event — FR-703, within the constraints of FR-720.
 *
 * Kind and class only. The detail is withheld on purpose: it is safe by construction, but
 * FR-702 requires sizes in bands rather than exact values, and an exact byte count is a
 * weak identifier for a document. Nothing here needs it.
 */
export function toAnalyticsEvent(error: ToolError): {
  readonly kind: ErrorKind;
  readonly failureClass: AnalyticsFailureClass;
} {
  return Object.freeze({ kind: error.kind, failureClass: toAnalyticsClass(error) });
}
