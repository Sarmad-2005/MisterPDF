/**
 * The three quality levels — FR-115.
 *
 * Each is two numbers: the resolution an image is reduced to, at most, measured against the
 * largest page in the document, and the JPEG quality it is re-encoded at. That is the whole of
 * what a permissively licensed compressor can trade (CON-03, LIC-03): the bytes in a PDF that
 * can be made materially smaller without Ghostscript or MuPDF are its photographs and scans.
 *
 * ## The figures
 *
 * - **Light: 200 DPI, quality 0.85.** Prints cleanly. Most of what it saves comes from
 *   scans made at 300 DPI or more and photographs straight off a phone.
 * - **Balanced: 150 DPI, quality 0.72.** The default. Sharp on any screen and acceptable on
 *   paper; the setting for email and upload forms with a size limit.
 * - **Strong: 96 DPI, quality 0.55.** Screen reading only. Visibly softer images, and the
 *   smallest file this method produces.
 *
 * Product settings rather than limits, in the sense INV-4 means: changing one changes what the
 * tool *is*, which is a release rather than a configuration change, and the route's copy
 * describes them.
 *
 * > FR-115, CON-03, LIC-03
 */

import { createError, type ToolError } from '@misterpdf/core';

export const COMPRESSION_LEVELS = Object.freeze(['light', 'balanced', 'strong'] as const);

export type CompressionLevel = (typeof COMPRESSION_LEVELS)[number];

export const DEFAULT_LEVEL: CompressionLevel = 'balanced';

export interface LevelSettings {
  /** The most pixels per inch an image keeps, measured against the largest page. */
  readonly maxDpi: number;
  /** JPEG quality, 0 to 1. */
  readonly quality: number;
}

export const LEVEL_SETTINGS: Readonly<Record<CompressionLevel, LevelSettings>> = Object.freeze({
  light: Object.freeze({ maxDpi: 200, quality: 0.85 }), // config-exempt: product preset, see heading
  balanced: Object.freeze({ maxDpi: 150, quality: 0.72 }), // config-exempt: product preset, see heading
  strong: Object.freeze({ maxDpi: 96, quality: 0.55 }), // config-exempt: product preset, see heading
});

/** Refuse a level that is not one of the three. Reachable only from FR-601. */
export function checkLevel(level: string): ToolError | undefined {
  return (COMPRESSION_LEVELS as readonly string[]).includes(level)
    ? undefined
    : createError('InvalidInput', { expectation: 'text-value' });
}
