/**
 * The worker Crop PDF runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. It knows which tool it serves and `serveToolModule`
 * knows the protocol, which is why there is one of these per tool and one bridge for all of
 * them (MNT-02).
 *
 * This file is the reason pdf-lib never touches the main thread. The whole engine is in this
 * bundle, and this bundle is fetched when the worker is constructed, which the island does on
 * the user's first press. The thumbnail engine is a separate chunk entirely — the preview and
 * the page grid are drawn by pdf.js on the main thread's side of the fence, fetched when a
 * file is dropped (see `../thumbnails/render.ts`).
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { cropPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. pdf-lib writes numbers read out of the user's
// document to the console, and INV-6 does not distinguish between a log we wrote and a log
// a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(cropPdf, self as unknown as WorkerSelfPort);
