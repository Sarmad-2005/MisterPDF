/**
 * The worker Split PDF runs in — DC-06, PR-12, FR-501.
 *
 * The entry point, and nothing else. It knows which tool it serves and `serveToolModule`
 * knows the protocol, which is why there is one of these per tool and one bridge for all of
 * them (MNT-02).
 *
 * A near-copy of `merge-pdf.worker.ts`, differing in one identifier. That is the shape MNT-02
 * intends — adding a tool adds plumbing it does not modify — but two of them is enough to see
 * that the file is a template rather than a decision; `docs/duplication-report.md` says so.
 *
 * This file is the reason pdf-lib never touches the main thread. The whole engine — 166KB
 * over the wire — is in this bundle, and this bundle is fetched when the worker is
 * constructed, which the island does on the user's first press.
 *
 * `self` is the worker's global scope, and a structural `WorkerSelfPort` is what the bridge
 * asked for — `packages/core` names no DOM type, so that the same bridge serves the browser,
 * the server tier (FR-601) and the tests.
 */

import { serveToolModule, type WorkerSelfPort } from '@misterpdf/core';
import { splitPdf } from '@misterpdf/tools-client';

import { silenceThirdPartyLogging } from './silence.js';

// Before the engine is reachable, not after. pdf-lib writes numbers read out of the user's
// document to the console, and INV-6 does not distinguish between a log we wrote and a log a
// dependency wrote.
silenceThirdPartyLogging();

serveToolModule(splitPdf, self as unknown as WorkerSelfPort);
