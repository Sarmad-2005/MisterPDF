/**
 * An API refusal, read back into the taxonomy — CI-08, UI-10, FR-200.
 *
 * The server tier answers a failure with `toApiPayload`: a stable code, the message, whether
 * to retry, and the enumerated detail. The browser tier needs the `ToolError` that produced
 * it, because the interface renders a kind from its own catalogue (UI-11) rather than showing
 * a sentence that arrived over the network in whatever language the server was built with.
 *
 * ## Why every field is checked
 *
 * The body came over a network, and `renderUserMessage` trusts the detail it is given: a
 * `FileTooLarge` with no `limitBytes` renders "larger than the NaN MB we can accept", and an
 * `InvalidInput` naming an expectation the catalogue has no label for renders an empty
 * phrase. Neither is a security problem from our own server; both are a message that reads as
 * broken, from a proxy that rewrote a body or an API one version ahead of the page. So a
 * payload is decoded field by field against the same closed lists the types are built from,
 * and anything that does not check out becomes `Internal` — which is a message that is true.
 *
 * ## Why the lists are restated here
 *
 * The unions in `kinds.ts` are types, and a type has no value to test against at runtime.
 * Each list below is checked against its union in both directions at compile time, so a value
 * added to a union without being added here stops the build rather than decoding as
 * `Internal` for ever.
 */

import { createError, type ToolError } from './create.js';
import type {
  CorruptionStage,
  DocumentFeature,
  EngineCapability,
  EngineRefusal,
  ErrorKind,
  FormatId,
  InputExpectation,
  MemoryStage,
  NetworkPhase,
  QuotaScope,
  RateLimitScope,
  UnauthorizedReason,
} from './kinds.js';
import { ERROR_TAXONOMY } from './taxonomy.js';

/** Resolves to `true` only when `List` names every member of `Union` and nothing else. */
type Exactly<Union, List extends readonly unknown[]> = [Union] extends [List[number]]
  ? [List[number]] extends [Union]
    ? true
    : false
  : false;

const exact = <Union>() => <const List extends readonly Union[]>(
  list: List & (Exactly<Union, List> extends true ? unknown : never),
): List => list;

const FORMATS = exact<FormatId>()([
  'pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'xlsx', 'xls', 'ods', 'csv',
  'pptx', 'ppt', 'odp', 'jpg', 'png', 'html', 'md', 'zip',
]);
const EXPECTATIONS = exact<InputExpectation>()([
  'page-range', 'page-selection', 'file-selection', 'numeric-value', 'web-address',
  'text-value', 'position', 'job-identifier', 'download-link', 'operation',
]);
const FEATURES = exact<DocumentFeature>()([
  'xfa-form', 'no-form-fields', 'no-text-layer', 'expands-beyond-limit', 'nesting-too-deep',
  'document-type-declaration', 'no-scanned-pages', 'unreadable-scan', 'scanned-document',
  'too-many-pages', 'no-tables',
]);
const CORRUPTION_STAGES = exact<CorruptionStage>()(['header', 'cross-reference-table', 'page-tree', 'stream']);
const MEMORY_STAGES = exact<MemoryStage>()(['load', 'process', 'assemble']);
const CAPABILITIES = exact<EngineCapability>()([
  'office-conversion', 'pdf-structure', 'ocr', 'html-render', 'rasterize', 'layout-analysis', 'isolation',
]);
const REFUSALS = exact<EngineRefusal>()(['unsandboxed-outside-container']);
const RATE_SCOPES = exact<RateLimitScope>()(['ip-address', 'api-key', 'account']);
const QUOTA_SCOPES = exact<QuotaScope>()([
  'anonymous-daily', 'free-tier', 'subscription', 'organization', 'api-key',
]);
const NETWORK_PHASES = exact<NetworkPhase>()(['upload', 'download', 'status-poll', 'request']);
const UNAUTHORIZED_REASONS = exact<UnauthorizedReason>()([
  'missing-credentials', 'invalid-credentials', 'email-unverified', 'entitlement-required',
  'role-forbidden',
]);

type Fields = Readonly<Record<string, unknown>>;

const INTERNAL = createError('Internal', {});

function oneOf<T extends string>(list: readonly T[], value: unknown): T | undefined {
  return typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** The kind a published API code names, or nothing for a code this build does not know. */
function kindOf(code: unknown): ErrorKind | undefined {
  if (typeof code !== 'string') return undefined;
  for (const [kind, entry] of Object.entries(ERROR_TAXONOMY)) {
    if (entry.code === code) return kind as ErrorKind;
  }
  return undefined;
}

/** The error for one kind, if its detail checks out. */
function decode(kind: ErrorKind, detail: Fields): ToolError | undefined {
  switch (kind) {
    case 'InvalidInput': {
      const expectation = oneOf(EXPECTATIONS, detail['expectation']);
      return expectation === undefined ? undefined : createError(kind, { expectation });
    }
    case 'UnsupportedFormat': {
      const detected = detail['detected'] === 'unknown' ? 'unknown' : oneOf(FORMATS, detail['detected']);
      const listed = detail['accepted'];
      if (detected === undefined || !Array.isArray(listed)) return undefined;
      const accepted = listed.map((format) => oneOf(FORMATS, format));
      if (accepted.some((format) => format === undefined)) return undefined;
      const formats = accepted.filter((format): format is FormatId => format !== undefined);
      if (detail['feature'] === undefined) return createError(kind, { detected, accepted: formats });
      const feature = oneOf(FEATURES, detail['feature']);
      return feature === undefined ? undefined : createError(kind, { detected, accepted: formats, feature });
    }
    case 'FileTooLarge': {
      const limitBytes = count(detail['limitBytes']);
      const actualBytes = count(detail['actualBytes']);
      return limitBytes === undefined || actualBytes === undefined
        ? undefined
        : createError(kind, { limitBytes, actualBytes });
    }
    case 'PasswordRequired':
    case 'PasswordIncorrect':
    case 'Internal':
      return createError(kind, {});
    case 'CorruptDocument': {
      const stage = oneOf(CORRUPTION_STAGES, detail['stage']);
      return stage === undefined ? undefined : createError(kind, { stage });
    }
    case 'OutOfMemory': {
      const stage = oneOf(MEMORY_STAGES, detail['stage']);
      return stage === undefined ? undefined : createError(kind, { stage });
    }
    case 'Timeout': {
      const limitMs = count(detail['limitMs']);
      return limitMs === undefined ? undefined : createError(kind, { limitMs });
    }
    case 'RateLimited': {
      const scope = oneOf(RATE_SCOPES, detail['scope']);
      const retryAfterSeconds = count(detail['retryAfterSeconds']);
      return scope === undefined || retryAfterSeconds === undefined
        ? undefined
        : createError(kind, { scope, retryAfterSeconds });
    }
    case 'QuotaExceeded': {
      const scope = oneOf(QUOTA_SCOPES, detail['scope']);
      return scope === undefined ? undefined : createError(kind, { scope });
    }
    case 'EngineFailure': {
      const capability = oneOf(CAPABILITIES, detail['capability']);
      const exitCode = detail['exitCode'] === null ? null : count(detail['exitCode']);
      if (capability === undefined || exitCode === undefined) return undefined;
      if (detail['refusal'] === undefined) return createError(kind, { capability, exitCode });
      const refusal = oneOf(REFUSALS, detail['refusal']);
      return refusal === undefined ? undefined : createError(kind, { capability, exitCode, refusal });
    }
    case 'NetworkFailure': {
      const phase = oneOf(NETWORK_PHASES, detail['phase']);
      return phase === undefined ? undefined : createError(kind, { phase });
    }
    case 'Unauthorized': {
      const reason = oneOf(UNAUTHORIZED_REASONS, detail['reason']);
      return reason === undefined ? undefined : createError(kind, { reason });
    }
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

/**
 * The `ToolError` an API payload describes — the `{ code, detail }` of `toApiPayload`.
 *
 * Total: anything unrecognised, from an unknown code to one field of the wrong type, is
 * `Internal`. The message in the payload is never read; the interface renders its own.
 */
export function errorFromApiPayload(payload: unknown): ToolError {
  if (typeof payload !== 'object' || payload === null) return INTERNAL;
  const { code, detail } = payload as { readonly code?: unknown; readonly detail?: unknown };
  const kind = kindOf(code);
  if (kind === undefined || typeof detail !== 'object' || detail === null || Array.isArray(detail)) return INTERNAL;
  return decode(kind, detail as Fields) ?? INTERNAL;
}
