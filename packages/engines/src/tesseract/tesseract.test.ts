/**
 * The Tesseract adapter against a real engine, where one is installed with English data.
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { engineHosts } from '../testing/hosts.js';
import { describeOcrEngineContract, valueOf } from '../testing/contracts.js';
import { blankPng, textPng } from '../testing/fixtures.js';
import { TesseractOcrEngine } from './tesseract.js';

const TIMEOUT_MS = 60_000;

for (const host of await engineHosts('ocr')) {
  describe.skipIf(host.executable === undefined)(`TesseractOcrEngine, run ${host.name === 'host' ? 'on this machine' : 'in a container'}`, () => {
    let workRoot = '';
    beforeAll(() => {
      workRoot = mkdtempSync(path.join(tmpdir(), 'engines-ocr-'));
    });
    afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

    const engine = (): TesseractOcrEngine =>
      new TesseractOcrEngine({
        launcher: host.launcher(workRoot),
        executable: host.executable ?? '',
        workRoot, timeoutMs: TIMEOUT_MS, languages: ['english'] });

    describeOcrEngineContract(engine, () => textPng('HELLO WORLD'), { skipped: false, slow: true });

    it('reports itself available with English installed', async () => {
      expect((await engine().availability({ signal: new AbortController().signal })).available).toBe(true);
    });

    it('reads a blank page as no text, not as a failure', async () => {
      const recognition = valueOf(
        await engine().recognize({ image: blankPng(), format: 'png', languages: ['english'] }, {
          signal: new AbortController().signal,
        }),
      );
      expect(recognition.paragraphs).toEqual([]);
      expect(recognition.widthPx).toBe(200);
    }, TIMEOUT_MS);

    it('leaves no working files behind', () => {
      expect(readdirSync(workRoot)).toEqual([]);
    });
  });
}
