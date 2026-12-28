/**
 * The worker Compress PDF runs in — FR-115, DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. pdf-lib reads and rebuilds the document; the images are
 * decoded and re-encoded by the browser itself, through `createImageBitmap` and
 * `OffscreenCanvas`, which is why there is no second engine to load.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { compressPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable. pdf-lib warns about structures it reads out of the user's
// file, and INV-6 does not distinguish between a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(compressPdf, self as unknown as WorkerSelfPort);
