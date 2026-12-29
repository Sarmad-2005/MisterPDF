/**
 * Upload inspection: what the file is, and whether it is safe to hand to an engine —
 * FR-220, SEC-03, SEC-04, SEC-05.
 *
 * Runs on every upload before a job is queued, so nothing an engine reads has skipped it.
 * The answer is a format or a refusal from the error taxonomy; nothing read out of the
 * document travels with either (SEC-11).
 */

import { createError, type FormatId, type ToolError } from '@misterpdf/core';

import { detectFormat } from './detect.js';
import { Budget, type DecompressionLimits } from './limits.js';
import { inspectPdf } from './pdf.js';
import { Refused } from './refusal.js';
import { inspectArchive } from './zip.js';

export type { DecompressionLimits } from './limits.js';

export type Inspection =
  | { readonly ok: true; readonly format: FormatId }
  | { readonly ok: false; readonly error: ToolError };

const PACKAGES: ReadonlySet<FormatId> = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'zip']);

export async function inspectUpload(bytes: Buffer, limits: DecompressionLimits): Promise<Inspection> {
  const detection = detectFormat(bytes);
  if (detection.kind === 'encrypted-office') return { ok: false, error: createError('PasswordRequired', {}) };
  if (detection.kind === 'unknown') {
    return { ok: false, error: createError('UnsupportedFormat', { detected: 'unknown', accepted: [] }) };
  }
  const budget = new Budget(limits.maxBytes);
  try {
    if (PACKAGES.has(detection.format)) await inspectArchive(bytes, detection.format, 1, limits, budget);
    if (detection.format === 'pdf') await inspectPdf(bytes, limits, budget);
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.error };
    return { ok: false, error: createError('CorruptDocument', { stage: 'header' }) };
  }
  return { ok: true, format: detection.format };
}
