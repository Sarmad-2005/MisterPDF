/**
 * What a tool calls the files it produces — D-4, INV-6, FR-504.
 *
 * Every tool in FR-100 produces a file whose name comes from the input's: merge makes
 * `invoice-january-merged.pdf`, split makes `report-01-1-3.pdf`, and the thirty-nine still
 * to come will do the same thing. Merge and split each wrote their own version of it, with
 * six identical test cases apiece, which is why this is here rather than in either.
 *
 * ## Why a tool may touch a file name at all
 *
 * A suggested output name is the one use the contract permits for `InputDocument.name`,
 * and it is permitted because of where it goes: into the user's own save dialog, on the
 * user's own device. Nothing is transmitted. INV-6 keeps it out of logs, errors and
 * analytics by branding rather than by discipline — `FileName` is not assignable to
 * `string`, so it cannot reach an error detail or a log call without a cast review will
 * see. That is why these functions return a `FileName` rather than a string: the brand
 * survives the derivation.
 *
 * ## Why the name is derived rather than fixed
 *
 * A fixed `merged.pdf` collides in the downloads folder on the second attempt, which is
 * the state most people's downloads folder is actually in. A user who merged
 * `invoice-january.pdf` can tell at a glance which merge they are looking at.
 */

import { asFileName, type FileName } from '../errors/forbidden.js';
import type { FormatId } from '../errors/kinds.js';

/**
 * The extension each format is written with, lower case, with its leading dot.
 *
 * Here rather than as a constant in every tool, where it was an exempted literal repeated
 * once per module. These are not tunable limits and never will be: they are how
 * the formats in `FormatId` are spelled, fixed by the format specifications and by what
 * every operating system expects to see. Built from `FormatId` so that adding a format
 * stops this file compiling until somebody says what it is called.
 */
const EXTENSION_BY_FORMAT: Readonly<Record<FormatId, string>> = Object.freeze({
  pdf: '.pdf', // config-exempt: file extension of the format, ISO 32000-1
  docx: '.docx', // config-exempt: file extension of the format, ECMA-376
  doc: '.doc', // config-exempt: file extension of the format
  odt: '.odt', // config-exempt: file extension of the format, ISO 26300
  rtf: '.rtf', // config-exempt: file extension of the format
  txt: '.txt', // config-exempt: file extension of the format
  xlsx: '.xlsx', // config-exempt: file extension of the format, ECMA-376
  xls: '.xls', // config-exempt: file extension of the format
  ods: '.ods', // config-exempt: file extension of the format, ISO 26300
  csv: '.csv', // config-exempt: file extension of the format, RFC 4180
  pptx: '.pptx', // config-exempt: file extension of the format, ECMA-376
  ppt: '.ppt', // config-exempt: file extension of the format
  odp: '.odp', // config-exempt: file extension of the format, ISO 26300
  jpg: '.jpg', // config-exempt: file extension of the format, ISO/IEC 10918
  png: '.png', // config-exempt: file extension of the format, ISO/IEC 15948
  html: '.html', // config-exempt: file extension of the format
  md: '.md', // config-exempt: file extension of the format
  zip: '.zip', // config-exempt: file extension of the format, APPNOTE 6.3.10
});

/** The extension a format's files carry, with its leading dot. */
export function extensionFor(format: FormatId): string {
  return EXTENSION_BY_FORMAT[format];
}

/**
 * What is left when a format's own string is `undefined`.
 *
 * Reached by a file with no usable name at all — `''`, `'   '`, or a name that is nothing
 * but the extension. Rare from a browser's file picker and perfectly ordinary from the
 * programmatic interface (FR-601), where the name is whatever the caller sent.
 */
const FALLBACK_STEM = 'document'; // config-exempt: fallback file stem, not a tunable value

/**
 * The input's name with its extension taken off, ready to build an output name from.
 *
 * The extension is named by the caller rather than guessed, which is one argument more
 * than `docs/duplication-report.md` sketched and the reason is the other forty tools:
 * JPG to PDF (FR-111) strips `.jpg`, PDF to Word (FR-201) strips `.pdf`, and a function
 * that guessed from the last dot would turn `report.v2` into `report`. The tool knows what
 * it was given — `InputDocument.format` was established by content inspection (FR-220) —
 * so it is the thing that should say.
 *
 * Case-insensitive, because `REPORT.PDF` is a name people actually have, and the result
 * keeps the case the rest of the name arrived with.
 */
export function stemOf(name: FileName, format: FormatId): string {
  const extension = extensionFor(format);
  const withoutExtension: string = name.toLowerCase().endsWith(extension)
    ? name.slice(0, -extension.length)
    : name;
  const trimmed = withoutExtension.trim();
  return trimmed.length > 0 ? trimmed : FALLBACK_STEM;
}

/**
 * Build an output name from a stem and whatever distinguishes this file from its siblings.
 *
 * `derivedName('invoice-january', ['merged'], 'pdf')` is `invoice-january-merged.pdf`;
 * `derivedName('report', ['01', '1-3'], 'pdf')` is `report-01-1-3.pdf`. Empty parts are
 * dropped, so a caller that has nothing to add passes none and gets `report.zip`.
 *
 * The separator is not localised and deliberately so. This is part of a file name rather
 * than prose a visitor reads, so it does not belong in the catalogue (UI-11) — and a name
 * that changes with the interface language is a name that sorts differently in a folder
 * depending on which language the user had selected that day.
 */
export function derivedName(
  stem: string,
  parts: readonly string[],
  format: FormatId,
): FileName {
  const usable = parts.map((part) => part.trim()).filter((part) => part.length > 0);
  const base = [stem, ...usable].join('-');
  return asFileName(`${base}${extensionFor(format)}`);
}
