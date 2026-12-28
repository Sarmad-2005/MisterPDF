/**
 * The document information dictionary, read and written — FR-121.
 *
 * Four fields of the twelve ISO 32000-1 defines for `/Info`, because FR-121 names four: title,
 * author, subject and keywords. The rest of the dictionary is `/Creator`, `/Producer` and the
 * two dates, which are statements about the software and not about the document, and which the
 * user is offered no field for — but which the strip-all action does remove, because somebody
 * stripping the metadata out of a document means all of it.
 *
 * ## Why the read lives here and not in the interface
 *
 * FR-121 is the only requirement in the client tier that asks for a *read*, and the tool
 * contract has no shape for one: a tool is `(buffers, options) => buffers`, so a module that
 * answers "what is this document's title" cannot be a tool and must not pretend to be. It is a
 * function over a document instead, exported for `apps/web` to call from a worker — the same
 * separation the thumbnail renderer already has, where the engine work sits in a module and the
 * bundler-shaped part sits in the app.
 *
 * ## Values are written as hex strings
 *
 * `PDFHexString.fromText` writes UTF-16BE with a byte-order mark, which is how a PDF text string
 * carries anything outside PDFDocEncoding (ISO 32000-1 7.9.2.2). A literal string would hold an
 * English title and quietly mangle an Urdu one, which UI-11 is the whole of this product's
 * position against. pdf-lib writes its own entries the same way.
 *
 * ## An empty field removes the entry rather than writing an empty one
 *
 * `/Title ()` is not the same as no `/Title`. A reader with an empty title shows an empty title —
 * a blank window caption, a blank line in a library listing — where a reader with no title falls
 * back to the file name, which is what the user sees now and what they expect to go back to when
 * they clear the field. pdf-lib's own `setTitle('')` writes the empty string; this does not.
 *
 * ## Keywords are one string, not a list
 *
 * `/Keywords` is a single text string in the specification, and the separator is a convention
 * rather than a rule — Acrobat writes commas, other producers write spaces, and plenty of
 * documents contain keywords with spaces inside them. Splitting on either and rejoining would
 * silently rewrite somebody's keywords, and pdf-lib's `setKeywords(string[])` does exactly that
 * by joining with spaces. What the user typed is written through unchanged.
 */

import { PDFDict, PDFHexString, PDFName, PDFRef, PDFString, type PDFDocument } from 'pdf-lib';

/** The four fields FR-121 names. */
export const METADATA_FIELDS = ['title', 'author', 'subject', 'keywords'] as const;

/** One of the four. */
export type MetadataField = (typeof METADATA_FIELDS)[number];

/**
 * What the four fields hold.
 *
 * Every field is a `string` and none is optional: absent and empty are the same thing to a user
 * looking at a text box, and two ways to say "nothing" is two code paths for one state. The
 * conversion happens at the boundary, where a missing `/Title` is read as `''`.
 */
export type DocumentMetadata = Readonly<Record<MetadataField, string>>;

/** Nothing set. */
export const NO_METADATA: DocumentMetadata = Object.freeze({
  title: '',
  author: '',
  subject: '',
  keywords: '',
});

/** The `/Info` key each field is written to. */
const KEY_BY_FIELD: Readonly<Record<MetadataField, PDFName>> = Object.freeze({
  title: PDFName.of('Title'),
  author: PDFName.of('Author'),
  subject: PDFName.of('Subject'),
  keywords: PDFName.of('Keywords'),
});

/**
 * Everything the strip-all action removes.
 *
 * The four fields, the two the user is not offered, and the two dates. `/Trapped` is the
 * remaining entry the specification defines and is a printing statement rather than a personal
 * one; it is left, because removing it would change what a print shop is told about the file.
 */
const STRIPPED_KEYS: readonly PDFName[] = Object.freeze([
  ...Object.values(KEY_BY_FIELD),
  PDFName.of('Creator'),
  PDFName.of('Producer'),
  PDFName.of('CreationDate'),
  PDFName.of('ModDate'),
]);

/** `/Metadata`, the catalogue's XMP packet. See `stripMetadata`. */
const XMP = PDFName.of('Metadata');

/**
 * The document information dictionary, if the document has one.
 *
 * pdf-lib's own `getInfoDict` is private, and it *creates* the dictionary when there is none —
 * which is the wrong half of its behaviour for three of the four callers here. A read must not
 * change the document it is reading, and a strip must not add an empty dictionary to a document
 * whose metadata was already absent. So the lookup and the creation are two functions.
 */
function existingInfoDict(document: PDFDocument): PDFDict | undefined {
  const existing = document.context.lookup(document.context.trailerInfo.Info);
  return existing instanceof PDFDict ? existing : undefined;
}

/** The information dictionary, created and attached if the document has none. */
function infoDictFor(document: PDFDocument): PDFDict {
  const existing = existingInfoDict(document);
  if (existing !== undefined) return existing;

  const created = PDFDict.withContext(document.context);
  document.context.trailerInfo.Info = document.context.register(created);
  return created;
}

/** One `/Info` value as text, whichever of the two string types it was written as. */
function textOf(value: unknown): string {
  if (value instanceof PDFHexString) return value.decodeText();
  if (value instanceof PDFString) return value.decodeText();
  return '';
}

/**
 * What the document says about itself.
 *
 * Reads the dictionary directly rather than through pdf-lib's getters, because `getKeywords()`
 * returns whatever is there as a string while `setKeywords()` takes an array — a round trip
 * through the pair is not the identity, and a read used to fill a form the user then saves has
 * to be.
 */
export function readMetadata(document: PDFDocument): DocumentMetadata {
  const info = existingInfoDict(document);
  if (info === undefined) return NO_METADATA;
  return {
    title: textOf(info.get(KEY_BY_FIELD.title)),
    author: textOf(info.get(KEY_BY_FIELD.author)),
    subject: textOf(info.get(KEY_BY_FIELD.subject)),
    keywords: textOf(info.get(KEY_BY_FIELD.keywords)),
  };
}

/** Write the four fields, removing the ones that were cleared. See the heading. */
export function writeMetadata(document: PDFDocument, metadata: DocumentMetadata): void {
  // Created if absent, because something is being written. The clearing branch below would be
  // happy without one, but a document given a title has an information dictionary by definition.
  const info = infoDictFor(document);
  for (const field of METADATA_FIELDS) {
    const key = KEY_BY_FIELD[field];
    const value = metadata[field];
    if (value.length === 0) {
      info.delete(key);
    } else {
      info.set(key, PDFHexString.fromText(value));
    }
  }
}

/**
 * Remove every piece of metadata the document carries.
 *
 * ## The XMP packet is the half that matters
 *
 * Modern producers write the same facts twice: once in `/Info` and once as an XMP packet hanging
 * off the catalogue, which is XML and carries the author's name, the producing application, and
 * often the original file name and a history of every edit. A strip that cleared `/Info` and
 * left `/Metadata` would look complete in every reader that shows a properties dialogue and
 * leave all of it in the file for anything that reads XMP — which is every search indexer and
 * every forensic tool. That is the failure this function exists to not have.
 *
 * It is removed whole rather than edited. XMP is extensible, so a packet may carry schemas
 * nobody here has heard of, and rewriting the parts we recognise would leave the parts we do
 * not. A document with no XMP is a document with no XMP.
 *
 * ## Deleting the entry is not deleting the packet
 *
 * This is the part that was wrong first and is easy to get wrong again. pdf-lib serialises every
 * indirect object it holds, referenced or not — so removing `/Metadata` from the catalogue makes
 * the packet unreachable while leaving its bytes in the output file, where every string in it is
 * still there to be read by anything that looks past the structure. `grep` finds the author's
 * name in a file that reports no author. The object itself therefore has to go out of the
 * context, which is what `context.delete` does and what the suite asserts by searching the saved
 * bytes rather than by reopening them.
 */
export function stripMetadata(document: PDFDocument): void {
  const info = existingInfoDict(document);
  if (info !== undefined) for (const key of STRIPPED_KEYS) info.delete(key);

  dropXmp(document, document.catalog);
  // Page-level XMP, which is rare and is the same disclosure. A page may carry its own packet
  // (ISO 32000-1 14.3.2), and a reader that merges page metadata would find it.
  for (const page of document.getPages()) dropXmp(document, page.node);
}

/** Remove a `/Metadata` entry and the object behind it. See `stripMetadata`. */
function dropXmp(document: PDFDocument, holder: PDFDict): void {
  const entry = holder.get(XMP);
  holder.delete(XMP);
  if (entry instanceof PDFRef) document.context.delete(entry);
}

/** Whether a document carries an XMP packet, for the suite to assert against. */
export function hasXmpMetadata(document: PDFDocument): boolean {
  if (document.catalog.get(XMP) !== undefined) return true;
  return document.getPages().some((page) => page.node.get(XMP) !== undefined);
}

/** The `/Info` keys a document still has, for the suite to assert against. */
export function infoKeys(document: PDFDocument): readonly string[] {
  return (existingInfoDict(document)?.keys() ?? []).map((key) => key.asString());
}
