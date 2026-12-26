/**
 * What intake refuses, and why — FR-221, UI-10, HW-02.
 *
 * Three checks, each a pure function returning a `ToolError` or nothing, so that the
 * component can run them in the order that costs least and so that each can be tested
 * without a browser.
 *
 * The order is not cosmetic. A file's size is known from the `File` object without reading
 * a byte, so an oversized file is refused before anything is loaded into memory — which
 * matters most precisely when the file is too large to load. Reading a 600MB file in order
 * to discover it is over a 50MB limit is how a tab gets killed by the very check meant to
 * prevent it.
 *
 * None of these produce a message. They pick a kind; `renderUserMessage` turns it into
 * words, in the one place words live (UI-10, UI-11).
 */

import { createError, type FormatId, type ToolError } from '@misterpdf/core';

/** The limits intake enforces, as `packages/config` provides them (INV-4). */
export interface IntakeLimits {
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
}

/**
 * One file, too large on its own — FR-221, HW-02.
 *
 * Both figures travel with the error because the message states the limit as well as the
 * size: "larger than the 50 MB we can accept" is actionable, "too large" is not.
 */
export function checkFileSize(sizeBytes: number, limits: IntakeLimits): ToolError | undefined {
  if (sizeBytes <= limits.maxFileBytes) return undefined;
  return createError('FileTooLarge', {
    limitBytes: limits.maxFileBytes,
    actualBytes: sizeBytes,
  });
}

/**
 * The selection as a whole, too large to process — HW-02, PR-06.
 *
 * A separate check rather than the same one, because they catch different mistakes: one
 * oversized file is refused as it is dropped, while thirty acceptable files that together
 * exceed what the device can hold are refused as a set. The second is the case OI-03
 * measured, and the one a phone actually dies of.
 */
export function checkTotalSize(totalBytes: number, limits: IntakeLimits): ToolError | undefined {
  if (totalBytes <= limits.maxTotalBytes) return undefined;
  return createError('FileTooLarge', {
    limitBytes: limits.maxTotalBytes,
    actualBytes: totalBytes,
  });
}

/**
 * The wrong kind of file — FR-220.
 *
 * `accepted` comes from the tool's registry entry, so the formats a route advertises and
 * the formats its rejection names are the same list (INV-5).
 */
export function checkFormat(
  detected: FormatId | 'unknown',
  accepted: readonly FormatId[],
): ToolError | undefined {
  if (detected !== 'unknown' && accepted.includes(detected)) return undefined;
  return createError('UnsupportedFormat', { detected, accepted });
}
