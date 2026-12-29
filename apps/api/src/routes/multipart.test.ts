/**
 * The streaming multipart reader — CI-03. Split at every byte, so a boundary that arrives
 * in two pieces is found, and refusing every shape but one part named `file`.
 */

import { describe, expect, it } from 'vitest';

import { boundaryOf, filePart, MalformedUpload } from './multipart.js';

const BOUNDARY = 'xYzBoundary42';

function body(parts: readonly { name: string; content: string; filename?: string }[], { close = true } = {}): Buffer {
  const lines = parts.map(
    (part) =>
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${part.name}"${part.filename === undefined ? '' : `; filename="${part.filename}"`}\r\nContent-Type: application/octet-stream\r\n\r\n${part.content}\r\n`,
  );
  return Buffer.from(`${lines.join('')}${close ? `--${BOUNDARY}--\r\n` : ''}`, 'latin1');
}

async function* split(bytes: Buffer, size: number): AsyncGenerator<Buffer> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

async function read(bytes: Buffer, size = bytes.length): Promise<string> {
  const pieces: Buffer[] = [];
  for await (const piece of filePart(split(bytes, size), BOUNDARY)) pieces.push(piece);
  return Buffer.concat(pieces).toString('latin1');
}

describe('boundaryOf', () => {
  it.each([
    [`multipart/form-data; boundary=${BOUNDARY}`, BOUNDARY],
    [`multipart/form-data; boundary="${BOUNDARY}"`, BOUNDARY],
    [`Multipart/Form-Data;charset=utf-8; BOUNDARY=${BOUNDARY}`, BOUNDARY],
  ])('reads %s', (header, boundary) => {
    expect(boundaryOf(header)).toBe(boundary);
  });

  it.each([undefined, 'application/pdf', 'multipart/form-data', `multipart/form-data; boundary=${'a'.repeat(71)}`])('refuses %s', (header) => {
    expect(boundaryOf(header)).toBeUndefined();
  });
});

describe('filePart', () => {
  const content = `%PDF-1.7 ${'a\r\n--xYz'.repeat(50)} end`;

  it('yields the part named file, whatever piece size it arrives in', async () => {
    const bytes = body([{ name: 'file', filename: 'report.pdf', content }]);
    for (const size of [1, 2, 3, 7, 13, 64, 4096]) expect(await read(bytes, size)).toBe(content);
  });

  it.each([
    ['a part with another name', body([{ name: 'upload', content }])],
    ['two parts', body([{ name: 'file', content }, { name: 'file', content }])],
    ['a body cut off before its closing boundary', body([{ name: 'file', content }], { close: false })],
    ['no parts at all', Buffer.from(`--${BOUNDARY}--\r\n`)],
    ['something that is not multipart', Buffer.from('just bytes')],
  ])('refuses %s', async (_name, bytes) => {
    await expect(read(bytes)).rejects.toBeInstanceOf(MalformedUpload);
  });
});
