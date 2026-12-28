/**
 * The worker JPG to PDF runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. pdf-lib is in this bundle and this bundle is fetched
 * when the worker is constructed, which the island does on the user's first press. pdf.js is
 * not here: this tool assembles images into pages rather than taking pages apart, so it needs
 * no rasteriser and the route does not pay for one.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { jpgToPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. pdf-lib writes numbers read out of the user's
// file to the console, and INV-6 does not distinguish between a log we wrote and a log a
// dependency wrote.
silenceThirdPartyLogging();

serveToolModule(jpgToPdf, self as unknown as WorkerSelfPort);
