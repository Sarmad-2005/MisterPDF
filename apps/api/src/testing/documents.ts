/**
 * Documents for the API's suites, built byte by byte so each is exactly the shape a test
 * needs — including the shapes no honest program would write.
 */

import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

export interface ZipPart {
  readonly name: string;
  readonly content: Uint8Array | string;
  /** Deflate (the default) or store. */
  readonly stored?: boolean;
  /** Set the encrypted flag on the entry, without encrypting anything. */
  readonly encryptedFlag?: boolean;
}

const bytesOf = (content: Uint8Array | string): Buffer =>
  typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);

/**
 * A ZIP archive. `duplicateFirst` adds that many extra central-directory entries that all
 * point at the first entry's data: the overlapping-entries bomb.
 */
export function zip(parts: readonly ZipPart[], options: { readonly duplicateFirst?: number } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  const records: { name: Buffer; method: number; flags: number; crc: number; compressed: number; size: number; offset: number }[] = [];
  for (const part of parts) {
    const raw = bytesOf(part.content);
    const method = part.stored === true ? 0 : 8;
    const data = method === 0 ? raw : deflateRawSync(raw);
    const name = Buffer.from(part.name, 'utf8');
    const flags = part.encryptedFlag === true ? 1 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    // A real checksum: a reader that verifies it, as LibreOffice does, refuses a wrong one.
    const crc = crc32(raw);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    records.push({ name, method, flags, crc, compressed: data.length, size: raw.length, offset });
    offset += local.length + name.length + data.length;
  }
  const first = records[0];
  const all = first === undefined ? records : [...records, ...Array.from({ length: options.duplicateFirst ?? 0 }, () => first)];
  for (const record of all) {
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(record.flags, 8);
    central.writeUInt16LE(record.method, 10);
    central.writeUInt32LE(record.crc, 16);
    central.writeUInt32LE(record.compressed, 20);
    central.writeUInt32LE(record.size, 24);
    central.writeUInt16LE(record.name.length, 28);
    central.writeUInt32LE(record.offset, 42);
    centrals.push(central, record.name);
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(all.length, 8);
  end.writeUInt16LE(all.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'; // config-exempt: an OOXML namespace name, never fetched

/** A minimal Word document, with its main part's text or bytes as given. */
export function docx(documentXml: Uint8Array | string = '<w:document/>', extra: readonly ZipPart[] = []): Buffer {
  return zip([
    { name: '[Content_Types].xml', content: CONTENT_TYPES },
    { name: 'word/document.xml', content: documentXml },
    ...extra,
  ]);
}

/** A minimal OpenDocument text: `mimetype` first and stored, as the format requires. */
export function odt(): Buffer {
  return zip([
    { name: 'mimetype', content: 'application/vnd.oasis.opendocument.text', stored: true },
    { name: 'content.xml', content: '<office:document-content/>' },
  ]);
}

/** A one-page PDF, optionally with extra objects spliced in before the trailer. */
export function pdf(extraObjects = ''): Buffer {
  return Buffer.from(
    [
      '%PDF-1.7',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj',
      extraObjects,
      'trailer << /Root 1 0 R >>',
      '%%EOF',
      '',
    ].join('\n'),
    'latin1',
  );
}

/** A PDF stream object, its data compressed with `FlateDecode` `layers` times. */
export function flateStream(objectNumber: number, data: Buffer, layers = 1, dictionary = ''): Buffer {
  let encoded = data;
  for (let layer = 0; layer < layers; layer += 1) encoded = deflateSync(encoded);
  const filters = Array.from({ length: layers }, () => '/FlateDecode').join(' ');
  return Buffer.concat([
    Buffer.from(`${objectNumber} 0 obj << /Length ${encoded.length} /Filter [${filters}] ${dictionary} >>\nstream\n`, 'latin1'),
    encoded,
    Buffer.from('\nendstream endobj', 'latin1'),
  ]);
}

/** A PDF whose objects include the given ones, as raw bytes. */
export function pdfWith(objects: readonly Buffer[]): Buffer {
  const base = pdf();
  const cut = base.indexOf('trailer');
  return Buffer.concat([base.subarray(0, cut), ...objects.flatMap((object) => [object, Buffer.from('\n')]), base.subarray(cut)]);
}

/** A Compound File Binary container whose directory names the given streams. */
export function compoundFile(streamNames: readonly string[]): Buffer {
  const sector = 512;
  const header = Buffer.alloc(sector);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x3e, 0x18);
  header.writeUInt16LE(3, 0x1a);
  header.writeUInt16LE(0xfffe, 0x1c);
  header.writeUInt16LE(9, 0x1e);
  header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(1, 0x2c);
  header.writeUInt32LE(1, 0x30);
  header.writeUInt32LE(0xfffffffe, 0x3c);
  header.writeUInt32LE(0xfffffffe, 0x44);
  for (let index = 0; index < 109; index += 1) header.writeUInt32LE(index === 0 ? 0 : 0xffffffff, 0x4c + index * 4);

  const fat = Buffer.alloc(sector, 0xff);
  fat.writeUInt32LE(0xfffffffd, 0);
  fat.writeUInt32LE(0xfffffffe, 4);

  const directory = Buffer.alloc(sector);
  ['Root Entry', ...streamNames].slice(0, 4).forEach((name, index) => {
    const at = index * 128;
    const encoded = Buffer.from(name, 'utf16le');
    encoded.copy(directory, at);
    directory.writeUInt16LE(encoded.length + 2, at + 0x40);
    directory.writeUInt8(index === 0 ? 5 : 2, at + 0x42);
  });
  return Buffer.concat([header, fat, directory]);
}

/** What a Word document says about itself, in `docProps/core.xml`. */
export interface CoreProperties {
  readonly title: string;
  readonly creator: string;
  readonly subject: string;
  readonly keywords: string;
  /** W3C date-times, as Word writes them. */
  readonly created: string;
  readonly modified: string;
}

/**
 * A Word document a real converter opens: one paragraph, and the document's own
 * properties. For the conversion suites, which need something LibreOffice will render and
 * a title, author, subject and keywords to check it carried over (FR-800).
 */
export function wordDocument(text: string, properties: CoreProperties): Buffer {
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships'; // config-exempt: OOXML namespace, a format constant
  const officeRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'; // config-exempt: OOXML namespace, a format constant
  return zip([
    {
      name: '[Content_Types].xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' + // config-exempt: OOXML namespace, a format constant
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      content:
        `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${rels}">` +
        `<Relationship Id="rId1" Type="${officeRels}/officeDocument" Target="word/document.xml"/>` +
        `<Relationship Id="rId2" Type="${rels}/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    {
      name: 'word/document.xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + // config-exempt: OOXML namespace, a format constant
        `<w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    },
    {
      name: 'docProps/core.xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties' +
        ' xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"' + // config-exempt: OOXML namespace, a format constant
        ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"' + // config-exempt: Dublin Core namespace, a format constant
        ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' + // config-exempt: XML Schema namespace, a format constant
        `<dc:title>${properties.title}</dc:title><dc:creator>${properties.creator}</dc:creator>` +
        `<dc:subject>${properties.subject}</dc:subject><cp:keywords>${properties.keywords}</cp:keywords>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${properties.created}</dcterms:created>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${properties.modified}</dcterms:modified></cp:coreProperties>`,
    },
  ]);
}

/** An OpenDocument presentation a real converter opens: one slide per line of `slides`. */
export function presentation(slides: readonly string[]): Buffer {
  const pages = slides
    .map(
      (line, index) =>
        `<draw:page draw:name="slide${String(index + 1)}"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="10cm" svg:height="3cm">` +
        `<draw:text-box><text:p>${line}</text:p></draw:text-box></draw:frame></draw:page>`,
    )
    .join('');
  return zip([
    { name: 'mimetype', content: 'application/vnd.oasis.opendocument.presentation', stored: true },
    {
      name: 'META-INF/manifest.xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">' +
        '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/>' +
        '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>',
    },
    {
      name: 'content.xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"' +
        ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"' +
        ' xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.2">' +
        `<office:body><office:presentation>${pages}</office:presentation></office:body></office:document-content>`,
    },
  ]);
}
