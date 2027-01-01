/**
 * Rewriting what an office package says about itself — FR-800 to FR-802.
 *
 * An Office Open XML file (`.docx`, `.xlsx`, `.pptx`) is a ZIP of XML parts. A conversion
 * engine that writes one also writes itself into it:
 *
 *   - `docProps/app.xml` names the program, its version and the platform it ran on
 *     (`<Application>`, `<AppVersion>`), and records editing time nobody spent
 *     (`<TotalTime>`). FR-801.
 *   - `docProps/core.xml` holds the properties the engine chose rather than the ones the
 *     document had: LibreOffice's PDF import writes an empty title and author, its own
 *     interface language and a revision number, and drops everything the PDF said (OI-04).
 *     FR-800.
 *   - Theme parts carry the engine's name as the name of a colour scheme, a font scheme or
 *     the theme itself, which Word and PowerPoint show in their design menus. FR-801.
 *   - Every ZIP entry carries the moment of conversion as its modification time. That is not
 *     document metadata in FR-800's sense, but it is a date this system made up, and it
 *     says when the user converted the file (FR-802, in spirit).
 *
 * This rewrites exactly those parts and copies every other entry through unchanged, as the
 * compressed bytes it already was. So a picture is not decoded, and the package cannot grow
 * past what the engine wrote. The core properties are written from what the input document
 * said, and nothing else. Parts the engine wrote for the document itself, such as slide
 * counts in `app.xml`, are kept.
 *
 * Which names count as the engine's is the adapter's knowledge and is passed in. This
 * module knows the format, not which program wrote it.
 *
 * The input is an engine's output, not an upload, so it is trusted to be a well-formed
 * package. It is still parsed defensively: a package this cannot read is refused rather
 * than passed through, since passing it through would deliver the stamp.
 */

import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

import type { DocumentProperties } from '../capabilities/document-properties.js';

const LOCAL_HEADER = 0x04034b50; // config-exempt: ZIP local file header signature (APPNOTE 4.3.7)
const CENTRAL_HEADER = 0x02014b50; // config-exempt: ZIP central directory header signature (APPNOTE 4.3.12)
const END_OF_DIRECTORY = 0x06054b50; // config-exempt: ZIP end of central directory signature (APPNOTE 4.3.16)
const DATA_DESCRIPTOR = 0x08074b50; // config-exempt: ZIP data descriptor signature (APPNOTE 4.3.9.3)
const ZIP64_MARKER = 0xffffffff; // config-exempt: ZIP field value deferring to the ZIP64 extra field
const END_RECORD_BYTES = 22; // config-exempt: fixed size of the end of central directory record
const MAX_COMMENT_BYTES = 0xffff; // config-exempt: largest archive comment a ZIP can carry
const FLAG_DATA_DESCRIPTOR = 0x0008; // config-exempt: general purpose bit 3, sizes follow the data
const FLAG_UTF8 = 0x0800; // config-exempt: general purpose bit 11, names are UTF-8
const METHOD_DEFLATE = 8; // config-exempt: ZIP compression method, deflate
/** 00:00:00 on 1 January 1980, the earliest moment a ZIP timestamp can state. */
const DOS_TIME = 0; // config-exempt: MS-DOS time field for midnight
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // config-exempt: MS-DOS date field for 1980-01-01

const CORE_PART = 'docProps/core.xml'; // config-exempt: OPC core properties part name, ECMA-376 Part 2
const APP_PART = 'docProps/app.xml'; // config-exempt: OOXML extended properties part name, ECMA-376 Part 1
const THEME_PART = /(^|\/)theme\/theme\d*\.xml$/;

/**
 * Extended-properties elements that describe the software or the session it ran in, never
 * the document. `Template` is included because it holds a path on the machine that wrote
 * the file. `Company` and `Manager` describe the document and are kept.
 */
const SOFTWARE_ELEMENTS = ['Application', 'AppVersion', 'TotalTime', 'Template'] as const;

export interface PackageRewrite {
  /** What the input document said about itself; the core properties become exactly this. */
  readonly properties: DocumentProperties;
  /**
   * Names the engine gives things after itself (`LibreOffice`), found as the value of a
   * `name` attribute in theme parts and replaced with a neutral one.
   */
  readonly engineNames: readonly string[];
}

/** Why a package could not be rewritten. Never a reason to deliver it as it was. */
class UnreadablePackage extends Error {
  constructor() {
    super('unreadable-package');
  }
}

interface Entry {
  readonly name: string;
  /** The central directory record, as read. */
  readonly central: Buffer;
  /** The local header, data and any data descriptor, as read. */
  readonly local: Buffer;
  readonly method: number;
  readonly flags: number;
}

const XML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/**
 * Text as XML character data. Characters XML 1.0 cannot carry at all, such as the C0
 * controls other than tab and line ends, are dropped. A PDF string can contain them, and
 * a part carrying one is a part Word refuses to open.
 */
export function xmlText(value: string): string {
  // eslint-disable-next-line no-control-regex -- the control characters are what is being removed
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, (c) => XML_ESCAPES[c] ?? c);
}

/** The core properties part, holding the input's properties and nothing else. */
export function corePropertiesXml(properties: DocumentProperties): string {
  const element = (tag: string, value: string | undefined, attributes = ''): string =>
    value === undefined ? '' : `<${tag}${attributes}>${xmlText(value)}</${tag}>`;
  const date = ' xsi:type="dcterms:W3CDTF"';
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
    '<cp:coreProperties',
    ' xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"', // config-exempt: OPC namespace name, never fetched
    ' xmlns:dc="http://purl.org/dc/elements/1.1/"', // config-exempt: Dublin Core namespace name, never fetched
    ' xmlns:dcterms="http://purl.org/dc/terms/"', // config-exempt: DCMI terms namespace name, never fetched
    ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">', // config-exempt: XML Schema instance namespace name, never fetched
    element('dc:title', properties.title),
    element('dc:subject', properties.subject),
    element('dc:creator', properties.author),
    element('cp:keywords', properties.keywords),
    element('dcterms:created', properties.created, date),
    element('dcterms:modified', properties.modified, date),
    '</cp:coreProperties>',
  ].join('');
}

/** The extended properties part with the software's elements taken out. */
export function withoutSoftware(appXml: string): string {
  let xml = appXml;
  for (const tag of SOFTWARE_ELEMENTS) {
    xml = xml.replace(new RegExp(`<${tag}\\s*/>|<${tag}(\\s[^>]*)?>[\\s\\S]*?</${tag}>`, 'g'), '');
  }
  return xml;
}

/** A theme part with each engine name used as a `name` attribute replaced by a neutral one. */
export function withoutEngineNames(themeXml: string, engineNames: readonly string[]): string {
  let xml = themeXml;
  for (const engine of engineNames) {
    const escaped = engine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    xml = xml.replace(new RegExp(`(\\sname=")[^"]*${escaped}[^"]*(")`, 'gi'), '$1Office$2');
  }
  return xml;
}

function endOfDirectory(bytes: Buffer): number {
  const earliest = Math.max(0, bytes.length - END_RECORD_BYTES - MAX_COMMENT_BYTES);
  for (let at = bytes.length - END_RECORD_BYTES; at >= earliest; at -= 1) {
    if (bytes.readUInt32LE(at) === END_OF_DIRECTORY) return at;
  }
  throw new UnreadablePackage();
}

function entriesOf(bytes: Buffer): Entry[] {
  if (bytes.length < END_RECORD_BYTES) throw new UnreadablePackage();
  const end = endOfDirectory(bytes);
  const count = bytes.readUInt16LE(end + 10);
  const directoryOffset = bytes.readUInt32LE(end + 16);
  if (directoryOffset === ZIP64_MARKER) throw new UnreadablePackage();

  const records: { name: string; central: Buffer; method: number; flags: number; compressed: number; offset: number }[] = [];
  let at = directoryOffset;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== CENTRAL_HEADER) throw new UnreadablePackage();
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const compressed = bytes.readUInt32LE(at + 20);
    const offset = bytes.readUInt32LE(at + 42);
    if (compressed === ZIP64_MARKER || offset === ZIP64_MARKER) throw new UnreadablePackage();
    const length = 46 + bytes.readUInt16LE(at + 28) + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    if (at + length > bytes.length) throw new UnreadablePackage();
    const central = Buffer.from(bytes.subarray(at, at + length));
    const name = bytes.subarray(at + 46, at + 46 + bytes.readUInt16LE(at + 28)).toString('utf8');
    records.push({ name, central, method, flags, compressed, offset });
    at += length;
  }

  return records.map((record) => {
    const start = record.offset;
    if (start + 30 > bytes.length || bytes.readUInt32LE(start) !== LOCAL_HEADER) throw new UnreadablePackage();
    let finish = start + 30 + bytes.readUInt16LE(start + 26) + bytes.readUInt16LE(start + 28) + record.compressed;
    if ((record.flags & FLAG_DATA_DESCRIPTOR) !== 0) {
      finish += finish + 4 <= bytes.length && bytes.readUInt32LE(finish) === DATA_DESCRIPTOR ? 16 : 12;
    }
    if (finish > bytes.length) throw new UnreadablePackage();
    return { name: record.name, central: record.central, local: Buffer.from(bytes.subarray(start, finish)), method: record.method, flags: record.flags };
  });
}

/** The data of an entry that was deflated or stored. Other methods are not read. */
function contentOf(entry: Entry): string {
  const dataStart = 30 + entry.local.readUInt16LE(26) + entry.local.readUInt16LE(28);
  const compressed = entry.central.readUInt32LE(20);
  const data = entry.local.subarray(dataStart, dataStart + compressed);
  if (entry.method === 0) return data.toString('utf8');
  if (entry.method === METHOD_DEFLATE) return inflateRawSync(data).toString('utf8');
  throw new UnreadablePackage();
}

/** A new entry for `entry.name`, deflated, with no data descriptor and the epoch for its time. */
function replaced(entry: Pick<Entry, 'name'>, content: string): Entry {
  const raw = Buffer.from(content, 'utf8');
  const data = deflateRawSync(raw);
  const name = Buffer.from(entry.name, 'utf8');
  const flags = FLAG_UTF8;
  const checksum = crc32(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(LOCAL_HEADER, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(METHOD_DEFLATE, 8);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(CENTRAL_HEADER, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(flags, 8);
  central.writeUInt16LE(METHOD_DEFLATE, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(name.length, 28);
  return { name: entry.name, central: Buffer.concat([central, name]), local: Buffer.concat([local, name, data]), method: METHOD_DEFLATE, flags };
}

/**
 * The package with its core properties written from `rewrite.properties`, the software's
 * elements removed from its extended properties, the engine's names removed from its
 * themes, and every entry's timestamp set to the ZIP epoch. `undefined` for a package it
 * cannot read, or one with no core properties part to write.
 */
export function rewritePackage(document: Uint8Array, rewrite: PackageRewrite): Uint8Array | undefined {
  try {
    return rewritten(document, rewrite);
  } catch {
    return undefined;
  }
}

function rewritten(document: Uint8Array, rewrite: PackageRewrite): Uint8Array {
  const entries = entriesOf(Buffer.from(document.buffer, document.byteOffset, document.byteLength));
  if (!entries.some((entry) => entry.name === CORE_PART)) throw new UnreadablePackage();

  const parts = entries.map((entry) => {
    if (entry.name === CORE_PART) return replaced(entry, corePropertiesXml(rewrite.properties));
    if (entry.name === APP_PART) return replaced(entry, withoutSoftware(contentOf(entry)));
    if (THEME_PART.test(entry.name)) return replaced(entry, withoutEngineNames(contentOf(entry), rewrite.engineNames));
    return entry;
  });
  return assembled(parts);
}

/**
 * A new package holding exactly `parts`, in order, each deflated and dated at the ZIP epoch.
 * For a package this system writes itself rather than one an engine wrote, so there is no
 * stamp to take out: nothing goes in that the caller did not name.
 */
export function packageOf(parts: readonly { readonly name: string; readonly content: string }[]): Uint8Array {
  return assembled(parts.map((part) => replaced(part, part.content)));
}

/** The entries as one archive, every timestamp the ZIP epoch. */
function assembled(parts: readonly Entry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of parts) {
    const local = Buffer.from(entry.local);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    const central = Buffer.from(entry.central);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(offset, 42);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(END_RECORD_BYTES);
  end.writeUInt32LE(END_OF_DIRECTORY, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
