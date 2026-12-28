/**
 * The size report — FR-115.
 *
 * FR-115 asks for the original and resulting size. Both are computed here from bytes the island
 * holds — the file the user chose and the document the tool handed back — rather than taken
 * from anything the tool says about itself, so the report cannot disagree with the download.
 *
 * Decimal units, as the rest of the site uses (`unit.megabytes` in PDF to JPG): a megabyte is a
 * million bytes, which is what upload forms with a "10 MB limit" mean.
 *
 * > FR-115, UI-10
 */

/** What the result screen says about size. */
export interface SizeReport {
  readonly originalBytes: number;
  readonly resultBytes: number;
  /** How much smaller, as a percentage of the original, formatted for display. */
  readonly savedPercent: string;
  /** Nothing was saved: the tool handed back the original. */
  readonly unchanged: boolean;
}

const PERCENT = 100; // config-exempt: a percentage is per hundred
const KILOBYTE = 1_000; // config-exempt: the unit the catalogue's `unit.kilobytes` names
const MEGABYTE = 1_000_000; // config-exempt: the unit the catalogue's `unit.megabytes` names
/** Below this a percentage gets a decimal place, so a small saving is not shown as nothing. */
const FINE_BELOW = 10;

/**
 * The report for a run.
 *
 * A saving under ten percent keeps one decimal place and anything larger is whole, so that a
 * 0.4% saving reads as 0.4 rather than as 0 — which would contradict a smaller "after" figure —
 * and a 91% saving does not pretend to a precision nobody needs.
 */
export function compressionReport(originalBytes: number, resultBytes: number): SizeReport {
  const unchanged = resultBytes >= originalBytes;
  const saved = originalBytes > 0 && !unchanged ? (1 - resultBytes / originalBytes) * PERCENT : 0;
  const savedPercent = saved < FINE_BELOW ? (Math.floor(saved * 10) / 10).toString() : Math.floor(saved).toString();
  return { originalBytes, resultBytes, savedPercent, unchanged };
}

/** A byte count as a catalogue unit and the value to put in it. */
export function sizeOf(bytes: number): {
  readonly id: 'unit.kilobytes' | 'unit.megabytes';
  readonly value: string;
} {
  if (bytes < MEGABYTE) {
    return { id: 'unit.kilobytes', value: String(Math.max(1, Math.round(bytes / KILOBYTE))) };
  }
  return { id: 'unit.megabytes', value: (bytes / MEGABYTE).toFixed(1) };
}
