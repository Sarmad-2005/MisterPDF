/**
 * Upload inspection — FR-220, SEC-03, SEC-04, SEC-05.
 *
 * Detection by content alone, and refusal of the documents built to hurt whatever opens
 * them: bombs that unpack past the allowance, archives nested past the depth limit, PDFs
 * nested past theirs, and XML that declares a document type.
 */

import { describe, expect, it } from 'vitest';

import { compoundFile, docx, flateStream, odt, pdf, pdfWith, zip } from '../testing/documents.js';
import { inspectUpload, type DecompressionLimits } from './inspect.js';

const LIMITS: DecompressionLimits = {
  maxBytes: 1_000_000,
  maxArchiveDepth: 3,
  maxArchiveEntries: 100,
  maxPdfNesting: 50,
};

const zeros = (bytes: number): Buffer => Buffer.alloc(bytes);

const refusedFor = (feature: string) => ({ ok: false, error: { kind: 'UnsupportedFormat', detail: expect.objectContaining({ feature }) } });

describe('detection by content (FR-220)', () => {
  it.each([
    ['a PDF', pdf(), 'pdf'],
    ['a PDF whose header follows some junk, as the format allows', Buffer.concat([Buffer.from('junk\n'), pdf()]), 'pdf'],
    ['a Word document', docx(), 'docx'],
    ['an Excel workbook', zip([{ name: '[Content_Types].xml', content: '<Types/>' }, { name: 'xl/workbook.xml', content: '<w/>' }]), 'xlsx'],
    ['a PowerPoint deck', zip([{ name: '[Content_Types].xml', content: '<Types/>' }, { name: 'ppt/presentation.xml', content: '<p/>' }]), 'pptx'],
    ['an OpenDocument text', odt(), 'odt'],
    ['a plain ZIP', zip([{ name: 'a.txt', content: 'a' }]), 'zip'],
    ['a legacy Word document', compoundFile(['WordDocument']), 'doc'],
    ['a legacy Excel workbook', compoundFile(['Workbook']), 'xls'],
    ['a legacy PowerPoint deck', compoundFile(['PowerPoint Document']), 'ppt'],
    ['a PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), 'png'],
    ['a JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 'jpg'],
    ['an RTF document', Buffer.from('{\\rtf1 hello}'), 'rtf'],
    ['an HTML page', Buffer.from('  <!DOCTYPE html><p>x</p>'), 'html'],
    ['plain text', Buffer.from('hello, world\n'), 'txt'],
  ])('recognises %s', async (_name, bytes, format) => {
    expect(await inspectUpload(bytes, LIMITS)).toEqual({ ok: true, format });
  });

  it.each([
    ['binary noise', Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x10])],
    ['an empty file', Buffer.alloc(0)],
    ['a compound file holding nothing recognisable', compoundFile(['Something'])],
    ['text that is not valid UTF-8', Buffer.from([0x68, 0x69, 0xc3, 0x28])],
  ])('refuses %s as unrecognised', async (_name, bytes) => {
    expect(await inspectUpload(bytes, LIMITS)).toEqual({
      ok: false,
      error: { kind: 'UnsupportedFormat', detail: { detected: 'unknown', accepted: [] } },
    });
  });

  it('reports a password-protected Office document as needing a password, not as unknown', async () => {
    expect(await inspectUpload(compoundFile(['EncryptedPackage', 'EncryptionInfo']), LIMITS)).toEqual({
      ok: false,
      error: { kind: 'PasswordRequired', detail: {} },
    });
  });
});

describe('archive bombs (SEC-04)', () => {
  it('refuses a document whose one part unpacks past the allowance, however small its upload', async () => {
    const bomb = docx(zeros(5_000_000));
    expect(bomb.length).toBeLessThan(20_000);
    expect(await inspectUpload(bomb, LIMITS)).toEqual(refusedFor('expands-beyond-limit'));
  });

  it('counts the allowance across every part, so a bomb cannot spread itself thin', async () => {
    const parts = Array.from({ length: 8 }, (_, index) => ({ name: `word/media/part${index}.bin`, content: zeros(200_000) }));
    expect(await inspectUpload(docx('<w:document/>', parts), LIMITS)).toEqual(refusedFor('expands-beyond-limit'));
  });

  it('refuses directory entries that overlap: one compressed run counted many times', async () => {
    const overlapping = zip([{ name: '[Content_Types].xml', content: '<Types/>' }, { name: 'word/document.xml', content: '<w/>' }], { duplicateFirst: 3 });
    expect(await inspectUpload(overlapping, LIMITS)).toEqual(refusedFor('expands-beyond-limit'));
  });

  it('refuses archives nested past the depth limit', async () => {
    let nested = zip([{ name: 'core.txt', content: 'x' }]);
    for (let level = 0; level < 4; level += 1) nested = zip([{ name: `level${level}.zip`, content: nested }]);
    const document = docx('<w:document/>', [{ name: 'word/embeddings/object.bin', content: nested }]);
    expect(await inspectUpload(document, LIMITS)).toEqual(refusedFor('nesting-too-deep'));
  });

  it('accepts one embedded document, which ordinary Office files carry', async () => {
    const embedded = zip([{ name: '[Content_Types].xml', content: '<Types/>' }, { name: 'xl/workbook.xml', content: '<w/>' }]);
    const document = docx('<w:document/>', [{ name: 'word/embeddings/sheet.xlsx', content: embedded }]);
    expect(await inspectUpload(document, LIMITS)).toEqual({ ok: true, format: 'docx' });
  });

  it('refuses an archive with more entries than the limit', async () => {
    const many = Array.from({ length: 120 }, (_, index) => ({ name: `word/p${index}.xml`, content: '<p/>' }));
    expect(await inspectUpload(docx('<w:document/>', many), LIMITS)).toEqual(refusedFor('expands-beyond-limit'));
  });

  it('refuses an encrypted entry as needing a password', async () => {
    const document = docx('<w:document/>', [{ name: 'word/secret.bin', content: 'x', encryptedFlag: true }]);
    expect(await inspectUpload(document, LIMITS)).toEqual({ ok: false, error: { kind: 'PasswordRequired', detail: {} } });
  });

  it('refuses an archive whose directory points outside the file, as damaged', async () => {
    const broken = docx();
    broken.writeUInt32LE(0x7fffffff, broken.length - 6);
    expect(await inspectUpload(broken, LIMITS)).toMatchObject({ ok: false });
  });
});

describe('PDF bombs (SEC-04)', () => {
  it('accepts an ordinary PDF with a compressed stream', async () => {
    expect(await inspectUpload(pdfWith([flateStream(4, Buffer.from('BT /F1 12 Tf (hello) Tj ET'))]), LIMITS)).toEqual({ ok: true, format: 'pdf' });
  });

  it('refuses a stream that unpacks past the allowance', async () => {
    const bomb = pdfWith([flateStream(4, zeros(5_000_000))]);
    expect(bomb.length).toBeLessThan(20_000);
    expect(await inspectUpload(bomb, LIMITS)).toEqual(refusedFor('expands-beyond-limit'));
  });

  it('refuses a stream whose filter is stacked to multiply it', async () => {
    const bomb = pdfWith([flateStream(4, zeros(3_000_000), 3)]);
    expect(await inspectUpload(bomb, LIMITS)).toEqual(refusedFor('expands-beyond-limit'));
  });

  it('refuses objects nested past the limit', async () => {
    const deep = `4 0 obj ${'['.repeat(60)}${']'.repeat(60)} endobj`;
    expect(await inspectUpload(pdf(deep), LIMITS)).toEqual(refusedFor('nesting-too-deep'));
  });

  it('does not count brackets inside strings and comments as nesting', async () => {
    const harmless = `4 0 obj (${'['.repeat(80)}) endobj\n% ${'<<'.repeat(80)}`;
    expect(await inspectUpload(pdf(harmless), LIMITS)).toEqual({ ok: true, format: 'pdf' });
  });

  it('refuses nesting hidden inside a compressed object stream', async () => {
    const hidden = flateStream(4, Buffer.from(`${'<<'.repeat(60)}${'>>'.repeat(60)}`), 1, '/Type /ObjStm /N 1 /First 0');
    expect(await inspectUpload(pdfWith([hidden]), LIMITS)).toEqual(refusedFor('nesting-too-deep'));
  });
});

describe('external entities (SEC-05)', () => {
  const declaration = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><w:document>&e;</w:document>';

  it('refuses an XML part that declares a document type', async () => {
    expect(await inspectUpload(docx(declaration), LIMITS)).toEqual(refusedFor('document-type-declaration'));
  });

  it('refuses one written in UTF-16, which a byte search for ASCII would miss', async () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(declaration, 'utf16le')]);
    expect(await inspectUpload(docx(utf16), LIMITS)).toEqual(refusedFor('document-type-declaration'));
  });

  it('refuses one in a relationships part, not only in the document', async () => {
    const document = docx('<w:document/>', [{ name: '_rels/.rels', content: declaration }]);
    expect(await inspectUpload(document, LIMITS)).toEqual(refusedFor('document-type-declaration'));
  });

  it('accepts an SVG image that carries an ordinary document type, and refuses one declaring entities', async () => {
    const drawn = '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd"><svg/>';
    expect(await inspectUpload(docx('<w:document/>', [{ name: 'word/media/image1.svg', content: drawn }]), LIMITS)).toEqual({ ok: true, format: 'docx' });
    const hostile = docx('<w:document/>', [{ name: 'word/media/image1.svg', content: declaration }]);
    expect(await inspectUpload(hostile, LIMITS)).toEqual(refusedFor('document-type-declaration'));
  });

  it('refuses a PDF whose metadata stream declares a document type', async () => {
    const metadata = flateStream(4, Buffer.from(declaration), 1, '/Type /Metadata /Subtype /XML');
    expect(await inspectUpload(pdfWith([metadata]), LIMITS)).toEqual(refusedFor('document-type-declaration'));
  });
});
