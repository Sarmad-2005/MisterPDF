/**
 * Recognising an encrypted input before an engine meets it.
 *
 * Byte-level checks rather than parses, because the point is to answer "would this engine
 * stop and ask for a password" cheaply, and a full parse is the engine's job. Both checks
 * can be wrong in the safe direction only: a false negative lets the engine fail as it
 * would have anyway; a false positive needs a document that both is not encrypted and
 * carries the marker, which for a PDF means the bytes `/Encrypt` in the trailer region.
 */

/** How far back from the end of a PDF the trailer and its cross-reference stream are sought. */
const TRAILER_WINDOW_BYTES = 64 * 1024; // config-exempt: search window, larger than any real trailer

/** The `/Encrypt` key, as bytes. ISO 32000-1 7.5.5, Table 15. */
const ENCRYPT_KEY = new TextEncoder().encode('/Encrypt'); // config-exempt: format constant, ISO 32000-1

/** The compound-document signature. MS-CFB 2.2. */
const COMPOUND_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const; // config-exempt: format constant, MS-CFB

function contains(haystack: Uint8Array, needle: Uint8Array, from: number): boolean {
  outer: for (let start = Math.max(from, 0); start <= haystack.length - needle.length; start += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Does this PDF declare encryption?
 *
 * The `/Encrypt` entry lives in the trailer dictionary or, in a document with a
 * cross-reference stream, in that stream's dictionary — which is never itself compressed,
 * so the key is readable as bytes either way. Searched near the end, where both live, so
 * that a document whose text happens to mention the word is not misread.
 */
export function isEncryptedPdf(document: Uint8Array): boolean {
  return contains(document, ENCRYPT_KEY, document.length - TRAILER_WINDOW_BYTES);
}

/**
 * Is this "Office Open XML" file really a compound document?
 *
 * A `.docx`, `.xlsx` or `.pptx` is a ZIP. Protected with a password, Office writes it as an
 * MS-CFB compound file holding an `EncryptionInfo` stream and the encrypted package, so the
 * signature alone is the tell. Not meaningful for `.doc`, `.xls` or `.ppt`, which are
 * compound files whether encrypted or not.
 */
export function isEncryptedOfficeFile(document: Uint8Array): boolean {
  return COMPOUND_SIGNATURE.every((byte, index) => document[index] === byte);
}
