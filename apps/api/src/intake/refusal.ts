/**
 * The refusals inspection can produce, built once so each reads the same everywhere.
 */

import { createError, type DocumentFeature, type FormatId, type ToolError } from '@misterpdf/core';

export type Detected = FormatId | 'unknown';

export const featureRefusal = (format: Detected, feature: DocumentFeature): ToolError =>
  createError('UnsupportedFormat', {
    detected: format,
    accepted: format === 'unknown' ? [] : [format],
    feature,
  });

export const corrupt = (stage: 'header' | 'stream'): ToolError => createError('CorruptDocument', { stage });

/** Thrown inside inspection, caught at its edge. Never leaves `intake/`. */
export class Refused {
  constructor(readonly error: ToolError) {}
}
