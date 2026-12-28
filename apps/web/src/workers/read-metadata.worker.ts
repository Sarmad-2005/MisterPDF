/**
 * The worker that reads a document's metadata — FR-121, FR-501, PR-12, INV-6.
 *
 * The entry point, and nothing else. Not a tool and not served by `serveToolModule`: FR-121 asks
 * for a read, and a tool returns documents — see `edit-metadata.ts` in the tools package, which
 * argues why the contract was not widened for it. So this is the one worker in the product with a
 * protocol of its own, and the protocol is two messages long: bytes in, four strings out.
 *
 * The engine is reached from here and from nowhere else on this route, which is what keeps
 * pdf-lib out of the page's own chunk.
 */

import {
  createError,
  isToolError,
  ToolErrorException,
  type ToolError,
} from '@misterpdf/core';
import { readDocumentMetadata } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// pdf-lib warns to the console while parsing, and its warnings carry object numbers and byte
// offsets out of the user's document. INV-6 does not distinguish between a log we wrote and a log
// a dependency wrote.
silenceThirdPartyLogging();

/** What arrives. */
interface ReadRequest {
  readonly bytes: ArrayBuffer;
}

/** Whether a message is one of ours. */
function isRequest(data: unknown): data is ReadRequest {
  return (
    typeof data === 'object' &&
    data !== null &&
    'bytes' in data &&
    (data as { readonly bytes: unknown }).bytes instanceof ArrayBuffer
  );
}

/**
 * Close the taxonomy, as `serveToolModule` does at the tool boundary.
 *
 * Four lines rather than a shared helper, because the one in `packages/core/src/tool/worker.ts`
 * is private to that module and exporting it would be a change to the contract package for the
 * sake of a reader that is not a tool. The reasoning is entirely that function's and is worth
 * reading there: a `RangeError` is what a browser raises when an allocation fails, which HW-02
 * says users will meet on the device the budgets are measured on, and REL-03 asks for an
 * explanatory message rather than a blank page. The stage is `load`, because loading is the only
 * thing this worker does.
 */
function classify(thrown: unknown): ToolError {
  if (thrown instanceof ToolErrorException) return thrown.error;
  if (isToolError(thrown)) return thrown;
  if (thrown instanceof RangeError) return createError('OutOfMemory', { stage: 'load' });
  return createError('Internal', {});
}

self.addEventListener('message', (event: MessageEvent<unknown>): void => {
  if (!isRequest(event.data)) {
    // A message nobody here sent, so it is ours rather than the document's.
    self.postMessage({ ok: false, error: createError('Internal', {}) });
    return;
  }

  const bytes = new Uint8Array(event.data.bytes);

  void readDocumentMetadata(bytes).then(
    (metadata) => {
      self.postMessage({ ok: true, metadata });
    },
    (thrown: unknown) => {
      self.postMessage({ ok: false, error: classify(thrown) });
    },
  );
});
