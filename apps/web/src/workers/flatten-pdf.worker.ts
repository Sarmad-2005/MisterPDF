/**
 * The worker Flatten PDF runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. pdf-lib rather than the structure engine, so this chunk carries no
 * WebAssembly at all; `apps/web/src/bundle.test.ts` asserts that from the built output rather
 * than from this comment.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { flattenPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// pdf-lib warns to the console while parsing — about objects it could not read, which means
// object numbers and byte offsets out of the user's document. INV-6 does not distinguish
// between a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(flattenPdf, self as unknown as WorkerSelfPort);
