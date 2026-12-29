/**
 * The worker Protect PDF runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else: it knows which tool it serves and `serveToolModule` knows
 * the protocol, which is why there is one of these per tool and one bridge for all of them
 * (MNT-02).
 *
 * This file is also why the structure engine never touches the main thread, and it is the half of FR-501 that
 * `../islands/ProtectPdfTool.tsx` cannot do on its own. The island constructs this worker on
 * the user's first press, so the chunk arrives then; and because `engines/structure/program.ts` reaches the
 * engine through `await import`, the 1.27MB of WebAssembly is a *further* chunk still, fetched
 * when the run actually starts rather than when the worker boots.
 *
 * Two engines in the package and only one of them here: nothing on this route imports pdf-lib,
 * because Protect does not parse the document at all — it hands the bytes to the engine and takes
 * bytes back. `apps/web/src/bundle.test.ts` asserts both halves against the built output.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { protectPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. The engine writes its diagnostics straight to the
// console — this build has no `print` hook to redirect them at module scope — and those
// messages carry object numbers and byte offsets read out of the user's document. INV-6 does
// not distinguish between a log we wrote and a log a dependency wrote.
silenceThirdPartyLogging();

serveToolModule(protectPdf, self as unknown as WorkerSelfPort);
