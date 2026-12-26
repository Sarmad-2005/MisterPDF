/**
 * Getting the result onto the user's device — UI-05, FR-504, INV-6.
 *
 * Three operations, separated from the component that offers them so that the two with any
 * logic in them can be tested without a browser.
 *
 * ## Where the bytes are, and are not
 *
 * A `Blob` is browser storage, not JavaScript heap, which is why OI-03's lean path took its
 * output as one: the output phase of a 50MB merge adds nothing to the heap that HW-02
 * budgets. The object URL that addresses it is same-origin and exists only inside this tab.
 * Nothing here uploads, and nothing here can: a download is the browser writing a blob it
 * already holds to the place the user chose.
 *
 * An object URL keeps its blob alive until it is revoked, so every one created here is
 * revoked. A page that creates one per download and revokes none holds every result the
 * user produced until the tab closes — which for a document tool means holding copies of
 * their documents, and INV-6 says content lives in exactly one place for exactly as long as
 * it is needed.
 */

import type { OutputDocument } from '@misterpdf/core';

/** The MIME types a result is offered as. */
const MIME_BY_FORMAT: Readonly<Record<string, string>> = Object.freeze({
  pdf: 'application/pdf', // config-exempt: IANA media type for the format
  zip: 'application/zip', // config-exempt: IANA media type for the format
  png: 'image/png', // config-exempt: IANA media type for the format
  jpg: 'image/jpeg', // config-exempt: IANA media type for the format
});

const OCTET_STREAM = 'application/octet-stream'; // config-exempt: IANA media type, RFC 2046

/**
 * A byte view the `Blob` constructor will accept.
 *
 * The one cast in this package, and here is the reason for it. `FileContent` is a branded
 * `Uint8Array`, which TypeScript types as a view over `ArrayBufferLike` — a union that
 * includes `SharedArrayBuffer`. `BlobPart` requires a view over `ArrayBuffer` specifically,
 * and the two differ by exactly that case.
 *
 * Nothing in MisterPDF ever puts a document in shared memory: `SharedArrayBuffer` requires
 * cross-origin isolation, the bytes arrive from a `File` read or come back from a worker as
 * a transfer, and both are plain `ArrayBuffer`. Shared memory would also be a second place
 * the content lives, which is the thing INV-6 is about.
 *
 * In one helper so that it is one cast rather than one per call site: `asFileName` and
 * `asFileContent` in `packages/core` are concentrated for the same reason, so that
 * `grep` counts them.
 */
function asBlobPart(bytes: Uint8Array): ArrayBufferView<ArrayBuffer> {
  return bytes as ArrayBufferView<ArrayBuffer>;
}

/** One result document, as a blob the browser can save. */
export function blobOf(document: OutputDocument): Blob {
  // `document.bytes` is a view; `slice()` on the view would copy. Handing the view straight
  // to the Blob constructor copies once, into blob storage, and the heap copy becomes
  // collectable — which is the behaviour wanted, not an accident.
  return new Blob([asBlobPart(document.bytes)], {
    type: MIME_BY_FORMAT[document.format] ?? OCTET_STREAM,
  });
}

/**
 * Several results, as one ZIP — UI-05.
 *
 * Stored, not compressed. The contents are PDFs and images, which are already compressed:
 * deflating them again spends CPU on a phone to make the file marginally larger. Storing is
 * a copy plus a checksum.
 *
 * `fflate` is imported dynamically, so a route whose tool produces one document — which is
 * every route today, merge included — never downloads it. That is PR-03's transfer budget
 * being spent only where it buys something.
 *
 * It is not an engine library in the INV-2 sense and does not belong behind
 * `packages/engines`: it processes the result's packaging rather than the document, and it
 * has to run in the browser, where a server-side adapter cannot.
 */
export async function zipOf(documents: readonly OutputDocument[]): Promise<Blob> {
  const { zip } = await import('fflate');

  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const [index, document] of documents.entries()) {
    // A ZIP with two identically named entries is a ZIP that extracts to one file, and two
    // documents can legitimately suggest the same name. The index is the disambiguator and
    // it is only applied where it is needed, so the ordinary case reads as the user expects.
    const unique =
      documents.filter((other) => other.suggestedName === document.suggestedName).length > 1
        ? `${index + 1}-${document.suggestedName}`
        : document.suggestedName;
    entries[unique] = [document.bytes, { level: 0 }];
  }

  const packed = await new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, { level: 0 }, (error, data) => {
      if (error) reject(error);
      else resolve(data);
    });
  });

  return new Blob([asBlobPart(packed)], { type: MIME_BY_FORMAT['zip'] ?? OCTET_STREAM });
}

/**
 * Hand a blob to the browser to save.
 *
 * The anchor is created, clicked and removed rather than rendered, because a visible link
 * to an object URL is a link a user can copy, bookmark and be confused by when it stops
 * working. The URL is revoked immediately afterwards: the download has already been handed
 * to the browser by then, and holding it would hold the document.
 */
export function saveBlob(blob: Blob, suggestedName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = suggestedName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    window.document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
