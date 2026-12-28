/**
 * The worker Redact PDF runs in — FR-122, DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. Two engines meet here: pdf.js draws the marked pages, which
 * the rasteriser imports dynamically so it arrives when the run starts rather than with the
 * route, and pdf-lib rebuilds the document around them.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { redactPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before either engine is reachable. pdf.js warns about fonts and structures read out of the
// user's file — on this route, the file whose contents the user is trying to remove — and
// INV-6 does not distinguish between a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(redactPdf, self as unknown as WorkerSelfPort);
