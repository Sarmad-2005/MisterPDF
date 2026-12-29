/**
 * Small, valid documents the fakes hand back, built byte by byte.
 *
 * A fake that returned arbitrary bytes would let a caller's test pass while the caller did
 * something with the result no real document would survive — so a fake PDF is a real PDF,
 * one page, with a correct cross-reference table, and the test fixtures use the same
 * builder. No PDF library is needed for it, which keeps the package's only dependency
 * `packages/core`.
 */

const encoder = new TextEncoder();

/**
 * A valid one-page PDF showing `text` in Helvetica, with a correct cross-reference table.
 * Lowercase ASCII text only, which is all the fixtures need and keeps escaping out of it.
 */
export function onePagePdf(text: string): Uint8Array {
  // Content-stream operators, ISO 32000-1 9.4: begin text, font, position, show, end.
  const stream = ['BT', '/F1 24 Tf', '72 720 Td', `(${text}) Tj`, 'ET'].join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return encoder.encode(body);
}
