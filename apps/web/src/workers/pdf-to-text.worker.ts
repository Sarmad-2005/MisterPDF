/**
 * The worker PDF to text runs in — FR-123, DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. pdf.js reads the text layer, imported dynamically by
 * `packages/tools-client/src/text/` so it arrives when the run starts rather than with the route.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { pdfToText } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable. pdf.js warns about fonts and structures read out of the user's
// file, and INV-6 does not distinguish between a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(pdfToText, self as unknown as WorkerSelfPort);
