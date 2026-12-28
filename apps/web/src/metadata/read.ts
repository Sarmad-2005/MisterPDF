/**
 * Asking a worker what a document says about itself — FR-121, FR-501, PR-12, INV-6.
 *
 * The main-thread half of FR-121's read. It spawns a worker, hands it the bytes, and waits for
 * four strings; the parsing happens over there.
 *
 * ## Why this is not simply `readDocumentMetadata(bytes)`
 *
 * Because that function parses a PDF, and parsing a 90MB document on the main thread is a frozen
 * page — PR-12 allows no main-thread block over 50ms, and the budget is measured on a mid-range
 * Android phone rather than on the machine this was written on. Every other engine call in the
 * product is already off the main thread: tools go through the worker bridge and thumbnails go
 * through pdf.js's own worker. A read is not an exception just because its answer is small.
 *
 * ## Why there is no static import of the tools package
 *
 * The island imports this module, so anything this module imports as a *value* lands in the
 * page's own chunk — which is pdf-lib, 420KB, downloaded by every visitor who reads the page and
 * leaves. Only the types cross this boundary, and they are erased. The engine is reachable from
 * `../workers/read-metadata.worker.ts` and from nowhere else on this route, which is the same
 * arrangement the tool workers have and what `bundle.test.ts` checks from the built output.
 *
 * ## Why a worker per read, torn down after it
 *
 * A read happens when a file is chosen, which is once or twice in a session, and a worker held
 * open between reads is a parked copy of the document's object graph on a device that may not
 * have the room for it (HW-02). Starting one costs a few milliseconds off the main thread; the
 * alternative costs memory for as long as the page is open.
 *
 * ## INV-6
 *
 * The bytes are transferred to the worker and the worker answers with four strings. Nothing is
 * fetched, nothing is stored, and the failure path carries a kind from the taxonomy rather than a
 * message — so a damaged document cannot put a byte offset, let alone a file name, anywhere.
 */

import { createError, ToolErrorException, type ToolError } from '@misterpdf/core';
import type { DocumentMetadata } from '@misterpdf/tools-client';

/**
 * Nothing set, as a value this side of the boundary.
 *
 * `packages/tools-client` exports the same constant, and importing it here would be a value
 * import that drags pdf-lib into the page bundle for the sake of four empty strings. The two are
 * checked against each other in `read.test.ts` rather than being kept in step by hand — the same
 * trade, for the same reason, as the password check Protect's island duplicates.
 */
export const EMPTY_METADATA: DocumentMetadata = Object.freeze({
  title: '',
  author: '',
  subject: '',
  keywords: '',
});

/** What the worker answers with. One shape, so the listener has one branch. */
export type MetadataReply =
  | { readonly ok: true; readonly metadata: DocumentMetadata }
  | { readonly ok: false; readonly error: ToolError };

/** Whether a message from the worker is one of ours. */
function isReply(data: unknown): data is MetadataReply {
  if (typeof data !== 'object' || data === null || !('ok' in data)) return false;
  const reply = data as { readonly ok: unknown };
  return typeof reply.ok === 'boolean';
}

/**
 * The title, author, subject and keywords of the document in `bytes`.
 *
 * Rejects with a `ToolErrorException` carrying a kind from the taxonomy: the document's own
 * refusal where it is damaged or encrypted, and `Internal` where the worker never came up or
 * answered with something unrecognisable. The caller renders either through `ErrorNotice`, so the
 * person is told what is wrong with the file at the moment they choose it rather than after
 * pressing a button that was always going to refuse.
 */
export async function readMetadataInWorker(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<DocumentMetadata> {
  signal?.throwIfAborted();

  const worker = new Worker(new URL('../workers/read-metadata.worker.ts', import.meta.url), {
    type: 'module',
  });

  try {
    return await new Promise<DocumentMetadata>((resolve, reject) => {
      const stop = (): void => {
        worker.onmessage = null;
        worker.onerror = null;
      };

      worker.onmessage = (event: MessageEvent<unknown>): void => {
        stop();
        if (!isReply(event.data)) {
          // A message in a shape nobody here sent. Ours, not the document's.
          reject(new ToolErrorException(createError('Internal', {})));
          return;
        }
        if (event.data.ok) resolve(event.data.metadata);
        else reject(new ToolErrorException(event.data.error));
      };

      // A worker that failed to start, or threw before its own handler could answer. The bridge
      // closes the taxonomy the same way and for the same reason: no user meets an unrendered
      // failure (REL-03).
      worker.onerror = (): void => {
        stop();
        reject(new ToolErrorException(createError('Internal', {})));
      };

      signal?.addEventListener(
        'abort',
        () => {
          stop();
          reject(signal.reason as Error);
        },
        { once: true },
      );

      // Transferred rather than copied, as in the tool bridge: handing over 50MB should cost
      // what handing over 50 bytes costs (PR-12). The caller keeps the file, not these bytes.
      const copy = bytes.slice();
      worker.postMessage({ bytes: copy.buffer }, [copy.buffer]);
    });
  } finally {
    // Whatever happened. A worker left running after a rejected read is a parked document.
    worker.terminate();
  }
}
