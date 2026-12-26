/**
 * Turning catalogue templates and raw quantities into text.
 *
 * All of it is catalogue-driven. Nothing here contains a word of English: the unit names,
 * the list separators and the templates all come from the catalogue, so a second language
 * needs a second catalogue and no code (UI-11).
 */

import type { StringCatalogue, StringId, StringParams } from './ids.js';

/** `{name}` placeholders. */
const PLACEHOLDER = /\{(\w+)\}/g;

/**
 * Substitute parameters into a template.
 *
 * A placeholder with no matching parameter is left as written rather than replaced with
 * an empty string. Showing `{limit}` to a user is bad; silently showing "larger than the
 * we can accept" is worse, because it looks like prose and nobody notices it is broken.
 */
export function interpolate(template: string, params: StringParams = {}): string {
  return template.replace(PLACEHOLDER, (written, name: string) => {
    const value = params[name];
    return value === undefined ? written : String(value);
  });
}

/** Look up an identifier and substitute its parameters. */
export function renderString(
  catalogue: StringCatalogue,
  id: StringId,
  params: StringParams = {},
): string {
  return interpolate(catalogue[id], params);
}

/**
 * A byte count as whole megabytes.
 *
 * Rounded up, because this renders limits: a 25,000,000-byte ceiling shown as "25 MB" is
 * right, and a 26,214,400-byte file shown as "25 MB" next to a "25 MB" limit reads as a
 * contradiction. Rounding up keeps the actual size strictly above the stated limit.
 */
export function formatMegabytes(catalogue: StringCatalogue, bytes: number): string {
  const megabytes = Math.max(1, Math.ceil(bytes / 1_000_000));
  return renderString(catalogue, 'unit.megabytes', { value: megabytes });
}

/**
 * A duration in whole seconds or whole minutes, whichever reads better.
 *
 * Under two minutes stays in seconds; at or above, minutes, rounded up so "wait 90
 * seconds" does not become "wait 1 minute" and send the user back early.
 */
export function formatDuration(catalogue: StringCatalogue, milliseconds: number): string {
  const seconds = Math.max(1, Math.ceil(milliseconds / 1000));

  if (seconds < 120) {
    return renderString(catalogue, seconds === 1 ? 'unit.seconds.one' : 'unit.seconds.other', {
      value: seconds,
    });
  }

  const minutes = Math.ceil(seconds / 60);
  return renderString(catalogue, minutes === 1 ? 'unit.minutes.one' : 'unit.minutes.other', {
    value: minutes,
  });
}

/**
 * Join already-translated items into prose: "PDF, Word (.docx) or Excel (.xlsx)".
 *
 * Both separators come from the catalogue because both are language-dependent — the
 * comma as much as the conjunction.
 */
export function formatList(catalogue: StringCatalogue, items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';

  const final = items[items.length - 1] ?? '';
  const leading = items.slice(0, -1);
  return leading.join(catalogue['list.separator']) + catalogue['list.final-separator'] + final;
}
