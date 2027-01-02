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
import { pageCounter, TesseractOcrEngine } from './tesseract.js';

describe('pageCounter, reading what the engine prints as it works', () => {
  const counted = (total: number) => {
    const reported: number[] = [];
    const counter = pageCounter(total, { signal: new AbortController().signal, onProgress: ({ done }) => reported.push(done) });
    return { counter, reported };
  };

  it('counts a page finished when the next one starts, from lines split anywhere', () => {
    const { counter, reported } = counted(3);
    counter.read('Page 0 : page-00001.png\nPa');
    counter.read('ge 1 : page-00002.png\n');
    counter.read('Page 2 : page-00');
    expect(reported).toEqual([1]);
    counter.read('003.png\n');
    expect(reported).toEqual([1, 2]);
  });

  it('ignores anything else the engine says, a count it has already given, and one past the total', () => {
    const { counter, reported } = counted(2);
    counter.read('Warning: Invalid resolution 0 dpi. Using 70 instead.\nPage 1 : a.png\nPage 1 : a.png\nPage 7 : b.png\n');
    expect(reported).toEqual([1]);
  });

  it('reports nothing once closed, so nothing arrives after the call has resolved', () => {
    const { counter, reported } = counted(3);
    counter.close();
    counter.read('Page 1 : a.png\n');
    expect(reported).toEqual([]);
  });

  it('does nothing for a caller that asked for no progress', () => {
    expect(() => pageCounter(2, { signal: new AbortController().signal }).read('Page 1 : a.png\n')).not.toThrow();
  });
});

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
