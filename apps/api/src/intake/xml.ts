/**
 * Refusing XML that declares a document type — SEC-05.
 *
 * External entities are declared in a document type declaration; with none, there is
 * nothing for any parser downstream to resolve, whatever that parser's defaults are. Office
 * Open XML forbids DTDs outright (ECMA-376 Part 2, the Open Packaging Conventions), and
 * OpenDocument has no use for one, so a declaration in either is not a document's content
 * but an attempt — and refusing it at upload holds for every engine that will ever read the
 * document, rather than depending on each one being configured correctly.
 *
 * The server tier itself parses no XML: format detection reads ZIP entry names, never their
 * contents. If an ingestion path ever needs a parser, it is configured with entity
 * resolution off *and* still sees only documents this scanner passed.
 *
 * Scanned as bytes, in the three encodings XML permits without a declaration saying
 * otherwise — UTF-8 and UTF-16 in either byte order — because decoding first would mean
 * trusting the document's own claim about its encoding.
 */

const MARKERS = ['<!DOCTYPE', '<!ENTITY'] as const;

function encodings(marker: string): Buffer[] {
  const utf8 = Buffer.from(marker, 'latin1');
  const utf16le = Buffer.from(marker, 'utf16le');
  const utf16be = Buffer.from(utf16le);
  utf16be.swap16();
  return [utf8, utf16le, utf16be];
}

/** What a scanner looks for: any declaration, or only entity declarations (for SVG). */
export type DeclarationKind = 'any-declaration' | 'entity-declaration';

/** Every byte pattern for each kind, in any of the three encodings. */
const PATTERNS: Readonly<Record<DeclarationKind, readonly Buffer[]>> = {
  'any-declaration': MARKERS.flatMap(encodings),
  'entity-declaration': encodings('<!ENTITY'),
};
const LONGEST = Math.max(...PATTERNS['any-declaration'].map((pattern) => pattern.length));

/**
 * A scanner that is fed a part in pieces, so a marker split across two inflated chunks is
 * still found.
 */
export class DeclarationScanner {
  private tail = Buffer.alloc(0);
  private seen = false;

  constructor(private readonly kind: DeclarationKind = 'any-declaration') {}

  feed(chunk: Buffer): void {
    if (this.seen) return;
    const window = Buffer.concat([this.tail, chunk]);
    if (PATTERNS[this.kind].some((pattern) => window.includes(pattern))) this.seen = true;
    this.tail = window.subarray(Math.max(0, window.length - (LONGEST - 1)));
  }

  /** Whether any piece fed so far declared a document type or an entity. */
  get declared(): boolean {
    return this.seen;
  }
}

/** Whether a whole buffer declares one. */
export function declaresDocumentType(bytes: Buffer): boolean {
  const scanner = new DeclarationScanner();
  scanner.feed(bytes);
  return scanner.declared;
}

/** ZIP entries that are XML parts, by the names both package formats give them. */
export const isXmlPart = (name: string): boolean => /\.(xml|rels|vml)$/i.test(name);

/**
 * SVG images are XML too, and routinely carry a harmless `<!DOCTYPE svg PUBLIC …>` from the
 * program that drew them, so for them only an entity declaration is refused.
 */
export const isSvgPart = (name: string): boolean => /\.svg$/i.test(name);
