/**
 * The worker Compare PDF runs in — FR-125, DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. pdf.js reads both documents' text, imported dynamically by
 * `packages/tools-client/src/text/` so it arrives when the run starts rather than with the route.
 * The comparison itself is plain JavaScript and runs here too, off the main thread: two long
 * documents are a lot of lines to line up.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { comparePdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable. pdf.js warns about fonts and structures read out of the user's
// files, and INV-6 does not distinguish between a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(comparePdf, self as unknown as WorkerSelfPort);
