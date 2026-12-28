/**
 * What each format is called on the wire — FR-220, FR-503, UI-02.
 *
 * The registry declares which formats a tool accepts (`acceptedFormats`), and three
 * separate things need those formats as media types rather than as identifiers: the file
 * picker's `accept` attribute, the `Blob` a result is handed to the browser as, and the
 * input description a route publishes. All three used to hold their own partial table —
 * `packages/ui` had two, keyed by a bare `string`, each covering only `pdf` and whatever
 * else its author happened to need — so a format added to `FormatId` acquired a silent
 * `undefined` in both.
 *
 * ## Why this is not configuration (INV-4)
 *
 * A media type is not a tunable value. `application/pdf` is registered with IANA and fixed
 * by the format specification; changing it would not change a limit, it would produce a
 * file the operating system refuses to open. Each line carries its exemption and the
 * authority it comes from, which is what INV-4 asks of a literal that is genuinely correct.
 *
 * ## Why it is keyed by `FormatId` and total
 *
 * `Readonly<Record<FormatId, string>>` does not compile until every format has an entry, so
 * adding a format to the taxonomy stops the build here until somebody says what it is
 * declared as. That is the same device `EXTENSION_BY_FORMAT` in `../tool/names.ts` uses for
 * the other half of the question — what a file of that format is *called* — and the two are
 * deliberately separate: a name is what the user sees in their downloads folder, a media
 * type is what a program is told. A tool derives the first and never the second.
 *
 * ## What this is not for
 *
 * Deciding whether a file is what it claims to be. FR-220 requires validation by content
 * inspection, never by the declared media type, and `packages/ui/src/intake/sniff.ts` is
 * what does that. A browser's `File.type` is a guess the operating system made from the
 * extension; these values are what MisterPDF *declares*, on the way out and in the picker's
 * filter, where being wrong costs a confusing dialog rather than an accepted attack.
 */

import type { FormatId } from '../errors/kinds.js';

/** The IANA media type each format is declared as. */
const MEDIA_TYPE_BY_FORMAT: Readonly<Record<FormatId, string>> = Object.freeze({
  pdf: 'application/pdf', // config-exempt: IANA media type, RFC 8118
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // config-exempt: IANA media type, ECMA-376
  doc: 'application/msword', // config-exempt: IANA media type
  odt: 'application/vnd.oasis.opendocument.text', // config-exempt: IANA media type, ISO 26300
  rtf: 'application/rtf', // config-exempt: IANA media type
  txt: 'text/plain', // config-exempt: IANA media type, RFC 2046
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // config-exempt: IANA media type, ECMA-376
  xls: 'application/vnd.ms-excel', // config-exempt: IANA media type
  ods: 'application/vnd.oasis.opendocument.spreadsheet', // config-exempt: IANA media type, ISO 26300
  csv: 'text/csv', // config-exempt: IANA media type, RFC 4180
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', // config-exempt: IANA media type, ECMA-376
  ppt: 'application/vnd.ms-powerpoint', // config-exempt: IANA media type
  odp: 'application/vnd.oasis.opendocument.presentation', // config-exempt: IANA media type, ISO 26300
  jpg: 'image/jpeg', // config-exempt: IANA media type, ISO/IEC 10918
  png: 'image/png', // config-exempt: IANA media type, RFC 2083
  html: 'text/html', // config-exempt: IANA media type, RFC 2854
  md: 'text/markdown', // config-exempt: IANA media type, RFC 7763
  zip: 'application/zip', // config-exempt: IANA media type, APPNOTE 6.3.10
});

/**
 * The media type a file of this format is declared as.
 *
 * Total over `FormatId`, so there is no `undefined` case to handle and no
 * `application/octet-stream` fallback to forget to handle — which is what the two partial
 * tables this replaced both did.
 */
export function mediaTypeFor(format: FormatId): string {
  return MEDIA_TYPE_BY_FORMAT[format];
}

/**
 * The media types a set of formats is declared as, in the order given and without
 * duplicates.
 *
 * Two formats can share a media type — `txt` and anything else text/plain would, if the
 * taxonomy grows one — and a picker filter listing the same type twice is a filter built by
 * a loop nobody read.
 */
export function mediaTypesFor(formats: readonly FormatId[]): readonly string[] {
  return [...new Set(formats.map(mediaTypeFor))];
}
