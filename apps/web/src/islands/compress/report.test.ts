/**
 * The size report, end to end — FR-115.
 *
 * The last block runs the real Compress tool over a real document and checks that what the
 * report says is what the bytes are: the original's length, the download's length, and the
 * percentage between them. That is the requirement — "reporting original and resulting size" —
 * asserted against the thing the user downloads rather than against a figure the tool claims.
 */

import { describe, expect, it } from 'vitest';

import { asFileContent, asFileName } from '@misterpdf/core';
import { COMPRESSION_LEVELS, compressPdf } from '@misterpdf/tools-client';

import { compressionReport, sizeOf } from './report';
import { LEVELS } from '../CompressPdfTool';

describe('compressionReport', () => {
  it('reports the two sizes it was given, unaltered', () => {
    const report = compressionReport(4_200_000, 1_100_000);
    expect(report.originalBytes).toBe(4_200_000);
    expect(report.resultBytes).toBe(1_100_000);
  });

  it('reports the saving as a whole percentage once it is large', () => {
    // 1.1 of 4.2 is 26.19%, so 73.8% smaller, shown as 73.
    expect(compressionReport(4_200_000, 1_100_000).savedPercent).toBe('73');
  });

  it('keeps a decimal for a small saving, so it does not read as none', () => {
    expect(compressionReport(1_000_000, 996_000).savedPercent).toBe('0.4');
  });

  it('never rounds a saving up', () => {
    // 9.99% smaller must not be shown as 10.
    expect(compressionReport(10_000, 9_001).savedPercent).toBe('9.9');
  });

  it('says nothing was saved when the original came back', () => {
    const report = compressionReport(5_000, 5_000);
    expect(report.unchanged).toBe(true);
    expect(report.savedPercent).toBe('0');
  });
});

describe('sizeOf', () => {
  it('uses kilobytes below a megabyte, and never says zero', () => {
    expect(sizeOf(5_488)).toEqual({ id: 'unit.kilobytes', value: '5' });
    expect(sizeOf(10)).toEqual({ id: 'unit.kilobytes', value: '1' });
  });

  it('uses megabytes with one decimal from a megabyte up', () => {
    expect(sizeOf(1_259_372)).toEqual({ id: 'unit.megabytes', value: '1.3' });
  });
});

describe('the levels the island offers', () => {
  it('are the levels the tool accepts, in the same order', () => {
    // The island cannot import the tool's list at runtime — a value import would put pdf-lib
    // in the page bundle — so it keeps its own, and this is what holds the two together.
    expect(LEVELS).toEqual([...COMPRESSION_LEVELS]);
  });
});

/**
 * A small, uncompressed, text-only PDF, written out by hand with a correct cross-reference
 * table: what an old producer writes, and something Compress can shrink losslessly without a
 * canvas — which this package's tests do not have.
 */
function plainPdf(): Uint8Array {
  const line = 'BT /F1 11 Tf 40 700 Td (the same line, written out plainly) Tj ET\n';
  const content = line.repeat(120);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${String(content.length)} >>\nstream\n${content}endstream`,
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

describe('reporting a real run accurately', () => {
  it('reports the sizes of the file chosen and the file downloaded', async () => {
    const original = plainPdf();
    const result = await compressPdf.run(
      { documents: [{ name: asFileName('notes.pdf'), format: 'pdf', bytes: asFileContent(original) }] },
      { level: 'balanced' },
      { onProgress: () => undefined, signal: new AbortController().signal },
    );
    const downloaded = result.documents[0];
    if (downloaded === undefined) return expect.unreachable('no document');

    const report = compressionReport(original.length, downloaded.bytes.byteLength);
    expect(report.originalBytes).toBe(original.length);
    expect(report.resultBytes).toBe(downloaded.bytes.byteLength);
    expect(report.unchanged).toBe(false);
    const expected = (1 - downloaded.bytes.byteLength / original.length) * 100;
    expect(Number(report.savedPercent)).toBeLessThanOrEqual(expected);
    expect(Number(report.savedPercent)).toBeGreaterThan(expected - 1);
  });

  it('reports no saving, and hands back the original, when there is nothing to save', async () => {
    const once = await compressPdf.run(
      { documents: [{ name: asFileName('notes.pdf'), format: 'pdf', bytes: asFileContent(plainPdf()) }] },
      { level: 'balanced' },
      { onProgress: () => undefined, signal: new AbortController().signal },
    );
    const first = once.documents[0];
    if (first === undefined) return expect.unreachable('no document');
    const twice = await compressPdf.run(
      { documents: [{ name: asFileName('notes.pdf'), format: 'pdf', bytes: first.bytes }] },
      { level: 'balanced' },
      { onProgress: () => undefined, signal: new AbortController().signal },
    );
    const second = twice.documents[0];
    if (second === undefined) return expect.unreachable('no document');
    const report = compressionReport(first.bytes.byteLength, second.bytes.byteLength);
    expect(report.unchanged).toBe(true);
    expect(report.savedPercent).toBe('0');
  });
});
