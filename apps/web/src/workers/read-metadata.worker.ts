/**
 * The worker that reads a document's metadata — FR-121, FR-501, PR-12, INV-6.
 *
 * The entry point, and nothing else. A read rather than a tool, served by `serveRead`; see
 * `../reads/bridge.ts` for why the two are different things. The engine is reached from here and
 * from nowhere else on this route, which is what keeps pdf-lib out of the page's own chunk.
 */

import { readDocumentMetadata } from '@misterpdf/tools-client';

import { serveRead } from './serve-read.js';

serveRead((bytes) => readDocumentMetadata(bytes));
