/**
 * The worker Add watermark runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. It knows which tool it serves and `serveToolModule`
 * knows the protocol, which is why there is one of these per tool and one bridge for all of
 * them (MNT-02).
 *
 * This tool is handed two documents rather than one, and both are transferred rather than
 * cloned — which is the reason the image is an input document instead of an option. Fifty
 * megabytes of PNG in a structured clone is exactly the main-thread block PR-12 forbids.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { addWatermark } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. pdf-lib writes numbers read out of the user's
// document to the console, and INV-6 does not distinguish between a log we wrote and a log
// a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(addWatermark, self as unknown as WorkerSelfPort);
