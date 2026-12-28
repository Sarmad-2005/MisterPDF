/**
 * The worker PDF to JPG runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. pdf.js is the engine here rather than pdf-lib, and it is
 * imported dynamically by the rasteriser rather than statically from this file: it is the
 * largest thing in any of these bundles, and the route should not pay for it until the user
 * presses convert. PDF to PNG's worker is this file with one identifier changed, and the two
 * share the engine chunk.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { pdfToJpg } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. pdf.js warns about fonts and structures read out
// of the user's file, and INV-6 does not distinguish between a log we wrote and a log a
// dependency wrote.
silenceThirdPartyLogging();

serveToolModule(pdfToJpg, self as unknown as WorkerSelfPort);
