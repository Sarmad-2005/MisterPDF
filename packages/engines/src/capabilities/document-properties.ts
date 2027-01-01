/**
 * A document's own description of itself — FR-800, FR-802.
 *
 * Title, author, subject and keywords, and the two dates, as the user's document states them.
 * They are what has to survive a conversion from PDF to an office format. The two formats
 * keep them in different places: a PDF in its information dictionary, an office package in
 * `docProps/core.xml`. The conversion engine does not carry them across. LibreOffice's PDF
 * import drops all of them (OI-04), so the pipeline reads them from the input with the
 * structure engine and hands them to the converter to write.
 *
 * Nothing in here names software. `/Producer` and `/Creator` in a PDF name the programs that
 * made it, not the document, and the office format has no place for them that does not
 * claim the office file was made by that program. So they are not carried over.
 */

/** A date as W3CDTF (`2024-03-05T09:00:00Z`), which is what office core properties hold. */
export type W3cDate = string & { readonly __w3cDate: unique symbol };

export interface DocumentProperties {
  readonly title?: string;
  readonly author?: string;
  readonly subject?: string;
  readonly keywords?: string;
  /** When the document says it was created. Never a date this system made up (FR-802). */
  readonly created?: W3cDate;
  /** When the document says it was last changed. Never refreshed by a conversion (FR-802). */
  readonly modified?: W3cDate;
}

/** A document that says nothing about itself. */
export const NO_PROPERTIES: DocumentProperties = Object.freeze({});

/** Where each property is in a PDF information dictionary. */
const TEXT_ENTRIES = [
  ['title', '/Title'],
  ['author', '/Author'],
  ['subject', '/Subject'],
  ['keywords', '/Keywords'],
] as const;
const DATE_ENTRIES = [
  ['created', '/CreationDate'],
  ['modified', '/ModDate'],
] as const;

/**
 * Properties from an information dictionary whose text entries have already been decoded.
 * Shared by every implementation, so the fake and the adapter agree on what is kept.
 */
export function propertiesFromInformation(entries: Readonly<Record<string, string>>): DocumentProperties {
  const properties: { -readonly [K in keyof DocumentProperties]: DocumentProperties[K] } = {};
  for (const [property, entry] of TEXT_ENTRIES) {
    const value = entries[entry]?.trim();
    if (value !== undefined && value !== '') properties[property] = value;
  }
  for (const [property, entry] of DATE_ENTRIES) {
    const raw = entries[entry];
    const value = raw === undefined ? undefined : w3cDateFromPdf(raw);
    if (value !== undefined) properties[property] = value;
  }
  return Object.freeze(properties);
}

/** `D:` then `YYYYMMDDHHmmSS`, all but the year optional, then `Z`, or `+HH'mm'` or `-HH'mm'`. Producers also write `Z'` and `Z00'00'`. */
const PDF_DATE = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:(Z)(?:00'?00'?|')?|([+-])(\d{2})'?(\d{2})?'?)?$/;

/**
 * A PDF date (ISO 32000-1 7.9.4) as W3CDTF, in UTC. `undefined` if it is not one.
 *
 * Only the year is required, and a missing month or day is January or the first. ISO 32000
 * leaves a date without an offset undefined relative to UT, and W3CDTF requires one once a
 * time is given. Such a date is read as UTC, which is what readers of PDF dates generally
 * do. The date is the document's own, restated in another notation.
 */
export function w3cDateFromPdf(value: string): W3cDate | undefined {
  const match = PDF_DATE.exec(value.trim());
  if (match === null) return undefined;
  const [, year, month = '01', day = '01', hour = '00', minute = '00', second = '00', zulu, sign, offsetHours = '00', offsetMinutes = '00'] = match;
  const fields = [year, month, day, hour, minute, second].map(Number);
  const [y = 0, mo = 1, d = 1, h = 0, mi = 0, s = 0] = fields;
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return undefined;
  // A day the month does not have: 31 February would otherwise come back as March.
  if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return undefined;
  const offset = zulu === undefined && sign !== undefined ? (sign === '-' ? -1 : 1) * (Number(offsetHours) * 60 + Number(offsetMinutes)) : 0;
  const instant = Date.UTC(y, mo - 1, d, h, mi, s) - offset * 60_000;
  return `${new Date(instant).toISOString().slice(0, 19)}Z` as W3cDate;
}
