/**
 * The worker that reports a document's form without refusing it — FR-118, FR-501, PR-12, INV-6.
 *
 * The entry point, and nothing else. Sign's read: which signature boxes the document has, and
 * whether it is an XFA form. Not FR-119's `read-form.worker.ts`, which refuses a document with no
 * fields to fill — most documents a person signs have none. See `../reads/bridge.ts`.
 */

import { readDocumentForm } from '@misterpdf/tools-client';

import { serveRead } from './serve-read.js';

serveRead((bytes) => readDocumentForm(bytes));
