/**
 * The worker Edit metadata runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. The *write* half of FR-121; the read half has a worker of
 * its own next to this one, because a read is not a tool and `serveToolModule` only serves tools.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { editMetadata } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// pdf-lib warns to the console while parsing — about objects it could not read, which means
// object numbers and byte offsets out of the user's document. INV-6 does not distinguish between
// a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(editMetadata, self as unknown as WorkerSelfPort);
