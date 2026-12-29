/**
 * The worker Scan to PDF runs in — FR-126, DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. Finding each sheet and squaring it up is a pass over every
 * pixel of a photograph — tens of millions of reads for a phone picture — which is exactly the
 * work PR-12 keeps off the main thread. pdf-lib builds the document around the pages.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { scanToPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// pdf-lib can warn to the console, and INV-6 does not distinguish between a log we wrote and a
// log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(scanToPdf, self as unknown as WorkerSelfPort);
