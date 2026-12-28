/**
 * Reading what a document says about itself — FR-121.
 *
 * The read half of FR-121, as a function rather than as a tool, for the reason set out in
 * `edit-metadata.ts`: a tool returns documents, and this returns four strings.
 *
 * ## Why it takes a signal and not a `ToolContext`
 *
 * Because there is no progress to report. Opening a document is one await with nothing to say in
 * the middle of it, and handing this a progress callback would be handing it a channel it has no
 * use for. The signal is here because a user who drops a 90MB file and immediately drops another
 * should not wait for the first parse to finish before seeing the second file's fields.
 *
 * ## It refuses the same way the tool does
 *
 * Through `loadDocument`, so a damaged document produces a kind from the taxonomy rather than a
 * pdf-lib error, and an encrypted one produces `PasswordRequired` — which is the correct answer
 * for a read as well. An interface that showed empty fields for an encrypted document would be
 * inviting the user to press a button that will refuse.
 */

import { asFileContent, type ToolContext } from '@misterpdf/core';

import { loadDocument } from '../pdf-lib/document.js';

import { readMetadata, type DocumentMetadata } from './metadata.js';

/**
 * The title, author, subject and keywords a document carries.
 *
 * `updateMetadata: false`, as in the tool: pdf-lib's stamping happens at load, so a read that
 * left it on would report a `/Producer` the document does not have — and, worse, the stamping
 * mutates the in-memory document, which is not what the word "read" promises.
 */
export async function readDocumentMetadata(
  bytes: Uint8Array,
  signal: AbortSignal = new AbortController().signal,
): Promise<DocumentMetadata> {
  // A context with nothing in it but the signal. `loadDocument` wants one so that an abort
  // landing mid-parse is a cancellation rather than a failure; see its heading.
  const ctx: ToolContext = { onProgress: () => undefined, signal };

  signal.throwIfAborted();
  const document = await loadDocument(asFileContent(bytes), ctx, 'load', false);
  signal.throwIfAborted();

  return readMetadata(document);
}
