/**
 * The worker that finds a form's fields — FR-119, FR-501, PR-12, INV-6.
 *
 * The entry point, and nothing else. A read rather than a tool, served by `serveRead`; see
 * `../reads/bridge.ts` for why the two are different things. It refuses exactly what the Fill
 * forms tool refuses, because `readFillableForm` calls the same check the tool does.
 */

import { readFillableForm } from '@misterpdf/tools-client';

import { serveRead } from './serve-read.js';

serveRead((bytes) => readFillableForm(bytes));
