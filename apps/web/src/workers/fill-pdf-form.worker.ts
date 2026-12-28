/**
 * The worker Fill PDF form runs in — FR-119, DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. The *write*; the field list the island renders from is a
 * read, served next to this by `read-form.worker.ts` through the shared read bridge.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { fillPdfForm } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// pdf-lib warns to the console while parsing — about objects it could not read, which means
// object numbers and byte offsets out of the user's document — and, filling a hybrid form, about
// the XFA packet it removes. INV-6 does not distinguish between a log we wrote and a log a
// dependency wrote.
silenceThirdPartyLogging();

serveToolModule(fillPdfForm, self as unknown as WorkerSelfPort);
