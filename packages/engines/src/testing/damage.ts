/**
 * PDFs damaged the ways real files are, for Repair PDF's suites (FR-210).
 *
 * A file is damaged in transit or by the program that wrote it far more often than it is
 * damaged at random: a download cut short, a cross-reference table whose offsets went stale
 * when something was inserted in front of them, a writer that never finished the trailer.
 * Each is drawn here from one sound three-page document, written by hand and uncompressed,
 * so a suite knows what was there to recover.
 */

/** What each page says, so a suite can ask which pages survived. */
export const DAMAGE_PAGE_WORDS = ['alpha', 'bravo', 'charlie'] as const; // config-exempt: fixture page text

/** The sound document's own title, which a repair must not lose when the trailer survives. */
export const DAMAGE_TITLE = 'Kept title'; // config-exempt: fixture metadata

export type Damage =
  /** Nothing wrong with it. */
  | 'sound'
  /** `startxref` points at the wrong place, as after a byte was inserted near the end. */
  | 'stale-offsets'
  /** Every object has moved: a line was inserted at the top, so every offset is wrong. */
  | 'shifted'
  /** The cross-reference table and trailer are gone, as when a writer stopped short. */
  | 'no-trailer'
  /** The file ends in the middle, as a cut-off download does: the last page and the font are lost. */
  | 'truncated'
  /** A header and nothing a reader could rebuild a document from. */
  | 'unrecoverable';

function sound(): string {
  const count = DAMAGE_PAGE_WORDS.length;
  const font = 3 + 2 * count;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${DAMAGE_PAGE_WORDS.map((_, index) => `${String(3 + 2 * index)} 0 R`).join(' ')}] /Count ${String(count)} >>`,
  ];
  for (const [index, word] of DAMAGE_PAGE_WORDS.entries()) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${String(font)} 0 R >> >> /Contents ${String(4 + 2 * index)} 0 R >>`,
    );
    // The page's drawing, one operator at a time: begin text, font, position, show, end.
    const content = ['BT', '/F1 24 Tf', '72 700 Td', `(${word}) Tj`, 'ET'].join(' ');
    objects.push(`<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`);
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const info = objects.length + 1;
  objects.push(`<< /Title (${DAMAGE_TITLE}) >>`);

  let out = '%PDF-1.7\n';
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(out.length);
    out += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  out += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info ${String(info)} 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return out;
}

/** The three-page document, damaged as named. */
export function damagedPdf(damage: Damage): Uint8Array {
  const whole = sound();
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
  switch (damage) {
    case 'sound':
      return encode(whole);
    case 'stale-offsets':
      return encode(whole.replace('startxref\n', 'startxref\n9'));
    case 'shifted':
      return encode(whole.replace('%PDF-1.7\n', '%PDF-1.7\n% one line more, and every offset is wrong\n'));
    case 'no-trailer':
      return encode(`${whole.slice(0, whole.indexOf('xref\n0'))}%%EOF\n`);
    case 'truncated':
      // Cut inside the second page's content: the first page survives, the rest does not.
      return encode(whole.slice(0, whole.indexOf('6 0 obj')));
    case 'unrecoverable':
      return encode('%PDF-1.7\nnothing to rebuild\n');
  }
}
