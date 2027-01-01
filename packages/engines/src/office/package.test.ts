/**
 * The office package rewrite, against packages shaped the way LibreOffice writes them: every
 * entry with a data descriptor and the moment of conversion as its timestamp, the program's
 * name in the extended properties and the theme, and empty core properties. The same check
 * against LibreOffice's real output is in `libreoffice.test.ts`.
 */

import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { propertiesFromInformation, w3cDateFromPdf, type DocumentProperties } from '../capabilities/document-properties.js';
import { corePropertiesXml, rewritePackage, withoutEngineNames, withoutSoftware } from './package.js';

interface Part {
  readonly name: string;
  readonly content: string | Uint8Array;
  readonly stored?: boolean;
}

/** A ZIP as LibreOffice writes one: bit 3 set, sizes in a signed data descriptor, a real timestamp. */
function libreOfficeZip(parts: readonly Part[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const part of parts) {
    const raw = typeof part.content === 'string' ? Buffer.from(part.content, 'utf8') : Buffer.from(part.content);
    const data = part.stored === true ? raw : deflateRawSync(raw);
    const method = part.stored === true ? 0 : 8;
    const name = Buffer.from(part.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0808, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0x8a48, 10); // 17:18:16
    local.writeUInt16LE(0x5e21, 12); // 2027-01-01
    local.writeUInt16LE(name.length, 26);
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc32(raw), 4);
    descriptor.writeUInt32LE(data.length, 8);
    descriptor.writeUInt32LE(raw.length, 12);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0808, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0x8a48, 12);
    central.writeUInt16LE(0x5e21, 14);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data, descriptor);
    centrals.push(central, name);
    offset += 30 + name.length + data.length + 16;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

interface ReadEntry {
  readonly name: string;
  readonly content: Buffer;
  readonly time: number;
  readonly date: number;
}

/** Every entry through the central directory, checking each checksum, as Word does. */
function readZip(bytes: Uint8Array): ReadEntry[] {
  const buffer = Buffer.from(bytes);
  let end = buffer.length - 22;
  while (buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const entries: ReadEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const method = buffer.readUInt16LE(at + 10);
    const checksum = buffer.readUInt32LE(at + 16);
    const compressed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const local = buffer.readUInt32LE(at + 42);
    expect(buffer.readUInt32LE(local), name).toBe(0x04034b50);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + compressed);
    const content = method === 0 ? Buffer.from(data) : inflateRawSync(data);
    expect(crc32(content), name).toBe(checksum);
    entries.push({ name, content, time: buffer.readUInt16LE(local + 10), date: buffer.readUInt16LE(local + 12) });
    expect(buffer.readUInt16LE(at + 12), name).toBe(buffer.readUInt16LE(local + 10));
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return entries;
}

const APP_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Template></Template><TotalTime>0</TotalTime><Application>LibreOffice/26.8.3.1$Linux_AARCH64 LibreOffice_project/680$Build-1</Application><AppVersion>15.0000</AppVersion><Slides>2</Slides></Properties>'; // config-exempt: the extended-properties namespace names, never fetched
const CORE_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator></dc:creator><dc:language>en-US</dc:language><cp:revision>0</cp:revision><dc:title></dc:title></cp:coreProperties>'; // config-exempt: OPC and Dublin Core namespace names, never fetched
const THEME_XML =
  '<a:theme name="Office"><a:themeElements><a:clrScheme name="LibreOffice"><a:dk1/></a:clrScheme><a:fontScheme name="Office"/></a:themeElements></a:theme>';
const SLIDE_XML = '<p:sld><a:t>LibreOffice is mentioned on this slide by its author</a:t></p:sld>';
const PICTURE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const PACKAGE = libreOfficeZip([
  { name: '_rels/.rels', content: '<Relationships/>' },
  { name: 'docProps/core.xml', content: CORE_XML },
  { name: 'docProps/app.xml', content: APP_XML },
  { name: 'ppt/theme/theme1.xml', content: THEME_XML },
  { name: 'ppt/slides/slide1.xml', content: SLIDE_XML },
  { name: 'ppt/media/image1.jpg', content: PICTURE, stored: true },
  { name: '[Content_Types].xml', content: '<Types/>' },
]);

const PROPERTIES = propertiesFromInformation({
  '/Title': 'Quarterly Review & Forecast',
  '/Author': 'Ayesha Khan',
  '/Subject': 'Finance',
  '/Keywords': 'q3, budget',
  '/CreationDate': "D:20240305140000+05'00'",
  '/ModDate': 'D:20240401100000Z',
  '/Producer': 'Microsoft PowerPoint',
  '/Creator': 'PowerPoint',
});

const part = (entries: readonly ReadEntry[], name: string): string =>
  entries.find((entry) => entry.name === name)?.content.toString('utf8') ?? '';

describe('PDF dates as office dates', () => {
  it.each([
    ['D:20240305090000Z', '2024-03-05T09:00:00Z'],
    ["D:20240305140000+05'00'", '2024-03-05T09:00:00Z'],
    ["D:20240305030000-06'00", '2024-03-05T09:00:00Z'],
    ['D:20240305090000', '2024-03-05T09:00:00Z'],
    ["D:20240305090000Z'", '2024-03-05T09:00:00Z'],
    ["D:20240305090000Z00'00'", '2024-03-05T09:00:00Z'],
    ['D:2024', '2024-01-01T00:00:00Z'],
    ['D:202403', '2024-03-01T00:00:00Z'],
  ])('reads %s as %s', (pdf, w3c) => {
    expect(w3cDateFromPdf(pdf)).toBe(w3c);
  });

  it.each(['', 'yesterday', '2024-03-05', 'D:20241305', 'D:20240231', 'D:20240305250000Z'])('refuses %j rather than guess', (value) => {
    expect(w3cDateFromPdf(value)).toBeUndefined();
  });
});

describe('properties from an information dictionary', () => {
  it('keeps what describes the document and not the software that made it (FR-800, FR-801)', () => {
    expect(PROPERTIES).toEqual({
      title: 'Quarterly Review & Forecast',
      author: 'Ayesha Khan',
      subject: 'Finance',
      keywords: 'q3, budget',
      created: '2024-03-05T09:00:00Z',
      modified: '2024-04-01T10:00:00Z',
    });
  });

  it('leaves out an empty entry and a date that is not one, and invents nothing in their place (FR-802)', () => {
    expect(propertiesFromInformation({ '/Title': '   ', '/CreationDate': 'soon' })).toEqual({});
  });
});

describe('rewriting a package LibreOffice wrote', () => {
  const rewritten = rewritePackage(PACKAGE, { properties: PROPERTIES, engineNames: ['LibreOffice'] });
  const entries = readZip(rewritten ?? new Uint8Array());

  it('produces a package every reader can open, with the same parts in the same order', () => {
    expect(rewritten).toBeDefined();
    expect(entries.map((entry) => entry.name)).toEqual([
      '_rels/.rels',
      'docProps/core.xml',
      'docProps/app.xml',
      'ppt/theme/theme1.xml',
      'ppt/slides/slide1.xml',
      'ppt/media/image1.jpg',
      '[Content_Types].xml',
    ]);
  });

  it('writes the core properties from the input document, and nothing the engine chose (FR-800)', () => {
    const core = part(entries, 'docProps/core.xml');
    expect(core).toContain('<dc:title>Quarterly Review &amp; Forecast</dc:title>');
    expect(core).toContain('<dc:creator>Ayesha Khan</dc:creator>');
    expect(core).toContain('<dc:subject>Finance</dc:subject>');
    expect(core).toContain('<cp:keywords>q3, budget</cp:keywords>');
    expect(core).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2024-03-05T09:00:00Z</dcterms:created>');
    expect(core).toContain('<dcterms:modified xsi:type="dcterms:W3CDTF">2024-04-01T10:00:00Z</dcterms:modified>');
    expect(core).not.toContain('language');
    expect(core).not.toContain('revision');
  });

  it('names no software anywhere it describes the package (FR-801)', () => {
    const app = part(entries, 'docProps/app.xml');
    for (const software of ['LibreOffice', 'Application', 'AppVersion', 'TotalTime', 'Template']) expect(app).not.toContain(software);
    expect(app).toContain('<Slides>2</Slides>');
    expect(part(entries, 'ppt/theme/theme1.xml')).toBe(
      '<a:theme name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1/></a:clrScheme><a:fontScheme name="Office"/></a:themeElements></a:theme>',
    );
  });

  it('leaves the document’s own content alone, even where it mentions the engine', () => {
    expect(part(entries, 'ppt/slides/slide1.xml')).toBe(SLIDE_XML);
    expect(new Uint8Array(entries.find((entry) => entry.name === 'ppt/media/image1.jpg')?.content ?? [])).toEqual(PICTURE);
  });

  it('dates every entry at the ZIP epoch rather than the moment of conversion', () => {
    for (const entry of entries) expect([entry.name, entry.time, entry.date]).toEqual([entry.name, 0, 33]);
  });

  it('writes a document with no properties as one with no properties, not empty ones', () => {
    const bare = readZip(rewritePackage(PACKAGE, { properties: {}, engineNames: ['LibreOffice'] }) ?? new Uint8Array());
    expect(part(bare, 'docProps/core.xml')).toMatch(/<cp:coreProperties[^>]*><\/cp:coreProperties>$/);
  });

  it('refuses a package it cannot read, rather than pass the stamp through', () => {
    expect(rewritePackage(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]), { properties: {}, engineNames: [] })).toBeUndefined();
    expect(rewritePackage(PACKAGE.subarray(0, PACKAGE.length - 30), { properties: {}, engineNames: [] })).toBeUndefined();
    const noCore = libreOfficeZip([{ name: 'docProps/app.xml', content: APP_XML }]);
    expect(rewritePackage(noCore, { properties: {}, engineNames: [] })).toBeUndefined();
  });
});

describe('the parts, one at a time', () => {
  it('drops the characters XML cannot carry from a property, and escapes the rest', () => {
    const properties: DocumentProperties = { title: 'a\u0001b <c> "d"' };
    expect(corePropertiesXml(properties)).toContain('<dc:title>ab &lt;c&gt; &quot;d&quot;</dc:title>');
  });

  it('removes self-closing and attributed software elements too', () => {
    expect(withoutSoftware('<P><Template/><Application x="1">A</Application><Words>3</Words></P>')).toBe('<P><Words>3</Words></P>');
  });

  it('renames only theme names that carry the engine’s name', () => {
    expect(withoutEngineNames('<a:fontScheme name="Calibri Light"/><a:clrScheme name="libreoffice 7"/>', ['LibreOffice'])).toBe(
      '<a:fontScheme name="Calibri Light"/><a:clrScheme name="Office"/>',
    );
  });
});
