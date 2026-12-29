/**
 * The comparison, written as a page — FR-125.
 *
 * FR-125 asks for the two documents side by side with the differences highlighted, and a tool
 * returns documents. So the side-by-side view *is* the document: one self-contained HTML file,
 * which the route shows in a frame and the user can download and open later, send to a colleague
 * or print. One rendering, so what is on screen and what is saved cannot disagree.
 *
 * ## What makes it safe to open
 *
 * Every character of document text is escaped, so a contract containing `<script>` shows those
 * eight characters. The file carries a Content-Security-Policy that permits its own inline style
 * and nothing else — no script, no image, no font, no request of any kind — so even a mistake in
 * the escaping could not make it fetch or run anything. The route frames it with an empty
 * `sandbox` attribute on top of that.
 *
 * ## The words are the caller's
 *
 * A tool contains no sentences (UI-11), and this page needs four. They arrive as options, from
 * the catalogue on the route and in whatever language that is — and from the caller's own
 * vocabulary over the programmatic interface (FR-601). Removed text is struck through and added
 * text underlined as well as coloured, so the difference does not depend on seeing colour
 * (WCAG 2.1, 1.4.1).
 *
 * > FR-125, UI-07, UI-11, INV-6
 */

import { interpolate } from '@misterpdf/core';

import type { Comparison, RowSide, Segment } from './comparison.js';

/** The page's words, from the caller's catalogue. Plain strings, so they cross a worker boundary. */
export interface CompareReportLabels {
  /** The page's title, and the heading above the two columns. */
  readonly title: string;
  /** The line shown when nothing differs. */
  readonly identical: string;
  /** The count of changes; `{removed}` and `{added}` are replaced with numbers of words. */
  readonly summary: string;
  /** A page reference in the margin; `{page}` is replaced with the page number. */
  readonly page: string;
}

const ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
});

/** Escape text for an HTML element or a quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

/** Everything the page may load: its own inline style. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'"; // config-exempt: CSP directive, W3C CSP Level 3

const STYLE = `
:root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
body { margin: 0; padding: 16px; }
h1 { font-size: 1.25rem; margin: 0 0 4px; }
.summary { margin: 0 0 16px; }
table { border-collapse: collapse; width: 100%; table-layout: fixed; }
th { text-align: left; padding: 6px 8px; border-bottom: 2px solid currentColor; overflow-wrap: anywhere; }
td { vertical-align: top; padding: 2px 8px; overflow-wrap: anywhere; }
td.page { width: 4.5em; font-size: 0.8em; opacity: 0.7; white-space: nowrap; }
tr.changed td { background: rgba(255, 200, 0, 0.12); }
del { background: rgba(220, 40, 40, 0.25); text-decoration: line-through; }
ins { background: rgba(40, 170, 70, 0.25); text-decoration: underline; }
@media (max-width: 640px) { body { padding: 8px; } td, th { padding: 2px 4px; } td.page { width: 3em; } }
`; // config-exempt: presentation of the report, not configuration

function segmentHtml(segment: Segment): string {
  const text = escapeHtml(segment.text);
  if (segment.kind === 'removed') return `<del>${text}</del>`;
  if (segment.kind === 'added') return `<ins>${text}</ins>`;
  return text;
}

function cells(side: RowSide | undefined, labels: CompareReportLabels): string {
  if (side === undefined) return '<td class="page"></td><td></td>';
  const page = escapeHtml(interpolate(labels.page, { page: side.pageNumber }));
  return `<td class="page">${page}</td><td>${side.segments.map(segmentHtml).join(' ')}</td>`;
}

/** The comparison as a complete HTML document. */
export function reportHtml(
  comparison: Comparison,
  names: { readonly before: string; readonly after: string },
  labels: CompareReportLabels,
): string {
  const identical = comparison.wordsAdded === 0 && comparison.wordsRemoved === 0;
  const summary = identical
    ? labels.identical
    : interpolate(labels.summary, {
        removed: comparison.wordsRemoved,
        added: comparison.wordsAdded,
      });
  const rows = comparison.rows
    .map(
      (row) =>
        `<tr${row.changed ? ' class="changed"' : ''}>${cells(row.before, labels)}${cells(row.after, labels)}</tr>`,
    )
    .join('\n');

  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(labels.title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    `<h1>${escapeHtml(labels.title)}</h1>`,
    `<p class="summary">${escapeHtml(summary)}</p>`,
    '<table>',
    `<thead><tr><th colspan="2">${escapeHtml(names.before)}</th><th colspan="2">${escapeHtml(names.after)}</th></tr></thead>`,
    `<tbody>\n${rows}\n</tbody>`,
    '</table>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
