/**
 * The worker Add header and footer runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. It knows which tool it serves and `serveToolModule` knows
 * the protocol, which is why there is one of these per tool and one bridge for all of them
 * (MNT-02). pdf-lib is in this bundle and this bundle is fetched when the worker is
 * constructed, which the island does on the user's first press.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { addHeaderFooter } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. pdf-lib writes numbers read out of the user's
// document to the console, and INV-6 does not distinguish between a log we wrote and a log a
// dependency wrote.
silenceThirdPartyLogging();

serveToolModule(addHeaderFooter, self as unknown as WorkerSelfPort);
