/**
 * Writing responses — CI-02, CI-08, UI-10, SEC-08.
 *
 * Every refusal is the error taxonomy's API payload: a stable code, the plain-language
 * message, whether to retry, and the enumerated detail. Nothing else describes a failure.
 */

import type { ServerResponse } from 'node:http';

import { en, toApiPayload, type ToolError } from '@misterpdf/core';

/** Headers every response carries. A download URL is a credential; none may leak by referrer or cache. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-site',
};

export function json(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  });
  response.end(text);
}

/** The HTTP status a refusal is answered with. */
export function statusFor(error: ToolError): number {
  switch (error.kind) {
    case 'InvalidInput':
      return error.detail.expectation === 'job-identifier' || error.detail.expectation === 'download-link' ? 404 : 400;
    case 'UnsupportedFormat':
      return 415;
    case 'FileTooLarge':
      return 413;
    case 'QuotaExceeded':
    case 'RateLimited':
      return 429;
    case 'PasswordRequired':
    case 'PasswordIncorrect':
    case 'CorruptDocument':
      return 422;
    case 'Unauthorized':
      return 401;
    default:
      return 500;
  }
}

export function refusal(response: ServerResponse, error: ToolError): void {
  json(response, statusFor(error), { error: toApiPayload(error, en) });
}
