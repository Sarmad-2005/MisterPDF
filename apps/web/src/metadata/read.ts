/**
 * Asking a worker what a document says about itself — FR-121, FR-501, PR-12, INV-6.
 *
 * FR-121's read, on the shared read bridge in `../reads/bridge.ts`, which explains why a read
 * is a worker away rather than a function call and why it is not a tool. What is particular to
 * this read is the two things the bridge asks of it: which worker to start, and what a valid
 * answer looks like.
 *
 * ## Why there is no static import of the tools package
 *
 * The island imports this module, so anything it imports as a *value* lands in the page's own
 * chunk — which is pdf-lib, 420KB, downloaded by every visitor who reads the page and leaves.
 * Only the types cross this boundary, and they are erased. The engine is reachable from
 * `../workers/read-metadata.worker.ts` and from nowhere else on this route, which is what
 * `bundle.test.ts` checks from the built output.
 */

import type { DocumentMetadata, MetadataField } from '@misterpdf/tools-client';

import { readInWorker } from '../reads/bridge.js';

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

/** The four fields, as a value this side of the boundary; checked in `read.test.ts`. */
const FIELDS = Object.keys(EMPTY_METADATA) as readonly MetadataField[];

/** Whether the worker answered with four strings, and nothing else. */
export function isMetadata(value: unknown): value is DocumentMetadata {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Readonly<Record<string, unknown>>;
  return (
    Object.keys(record).length === FIELDS.length &&
    FIELDS.every((field) => typeof record[field] === 'string')
  );
}

/** Starts this read's worker. A literal URL, so the bundler emits it. */
function spawn(): Worker {
  return new Worker(new URL('../workers/read-metadata.worker.ts', import.meta.url), {
    type: 'module',
  });
}

/**
 * The title, author, subject and keywords of the document in `bytes`.
 *
 * Rejects with a `ToolErrorException` carrying a kind, which the island renders through
 * `ErrorNotice` — so the person is told what is wrong with the file at the moment they choose
 * it rather than after pressing a button that was always going to refuse.
 */
export async function readMetadataInWorker(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<DocumentMetadata> {
  return readInWorker(spawn, bytes, isMetadata, signal);
}
