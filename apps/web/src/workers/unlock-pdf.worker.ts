/**
 * The worker Unlock PDF runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. The second of the two routes that reach the structure engine, and the only
 * other place in the product where 1.27MB of WebAssembly is fetched — on the first press, and
 * then only when a run actually starts, because `engines/structure/program.ts` reaches the engine through a
 * dynamic import inside this chunk rather than at its top. `apps/web/src/bundle.test.ts` asserts
 * that from the built output and asserts the other eleven workers are free of it.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { unlockPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. The engine writes its diagnostics straight to the
// console — this build has no `print` hook to redirect them at module scope — and those messages
// carry object numbers and byte offsets read out of the user's document. On this route they can
// also say "invalid password", which is not something to leave in a console for the next person
// at the machine. INV-6 does not distinguish between a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(unlockPdf, self as unknown as WorkerSelfPort);
