/**
 * The worker Sign PDF runs in — FR-118, DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. The signature boxes the island offers come from a read,
 * served next to this by `read-document-form.worker.ts` through the shared read bridge.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { signPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// pdf-lib warns to the console while parsing, and its warnings carry object numbers and byte
// offsets out of the user's document. INV-6 does not distinguish between a log we wrote and a log
// a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(signPdf, self as unknown as WorkerSelfPort);
