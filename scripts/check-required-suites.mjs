#!/usr/bin/env node
/**
 * Fail unless the suites that prove isolation actually ran (FR-227, SEC-02).
 *
 * Those suites skip on a machine without Docker or without the engines image, which is
 * right for a laptop and wrong for CI: a runner whose runtime stopped working would
 * otherwise pass green having proved nothing. CI runs them with vitest's JSON reporter and
 * hands the result here.
 *
 * Two kinds of requirement:
 *
 * - **every test** in a file under an isolation path — the job sandbox and the server
 *   pipeline — passed, and none was skipped;
 * - **every container-hosted test** of a real engine adapter — titles carrying
 *   `in a container` — passed, and none was skipped. The same files' `on this machine`
 *   suites are free to skip: the runner has no engines installed outside the image.
 *
 * Chromium is not in the second list yet: the browser refuses to start inside the job
 * container without its own sandbox, which the container's dropped capabilities forbid,
 * and whether to run it there without one is an open decision rather than a default.
 *
 * Usage: node scripts/check-required-suites.mjs results.json
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

const EVERY_TEST = ['packages/engines/src/sandbox/', 'apps/api/'];
const CONTAINER_HOSTED = [
  'packages/engines/src/qpdf/',
  'packages/engines/src/libreoffice/',
  'packages/engines/src/tesseract/',
];
const CONTAINER_TITLE = 'in a container';

const [resultsPath] = process.argv.slice(2);
if (resultsPath === undefined) {
  console.error('usage: check-required-suites.mjs <vitest json results>');
  process.exit(2);
}

const results = JSON.parse(readFileSync(resultsPath, 'utf8'));
const root = process.cwd();
/** @type {string[]} */
const problems = [];
/** @type {Map<string, number>} */
const passed = new Map();

/** @param {string} prefix */
const label = (prefix) => prefix.replace(/\/$/, '');
for (const prefix of [...EVERY_TEST, ...CONTAINER_HOSTED]) passed.set(prefix, 0);

for (const file of results.testResults) {
  const relative = path.relative(root, file.name);
  const everyTest = EVERY_TEST.find((prefix) => relative.startsWith(prefix));
  const hosted = CONTAINER_HOSTED.find((prefix) => relative.startsWith(prefix));
  const prefix = everyTest ?? hosted;
  if (prefix === undefined) continue;
  for (const test of file.assertionResults) {
    if (hosted !== undefined && !test.fullName.includes(CONTAINER_TITLE)) continue;
    if (test.status === 'passed') passed.set(prefix, (passed.get(prefix) ?? 0) + 1);
    else problems.push(`${test.status}: ${relative} > ${test.fullName}`);
  }
}

for (const [prefix, count] of passed) {
  console.log(`${label(prefix)}: ${count} required tests passed`);
  if (count === 0) problems.push(`no required test ran in ${label(prefix)}`);
}
for (const problem of problems) console.error(problem);
process.exit(problems.length === 0 ? 0 : 1);
