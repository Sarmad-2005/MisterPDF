/**
 * Each interface against its fake: the shared contract, plus what only a fake offers —
 * being told to fail.
 */

import { describe, expect, it } from 'vitest';

import { createError } from '@misterpdf/core';

import {
  describeDocumentConverterContract,
  describeHtmlRendererContract,
  describeJobSandboxContract,
  describeOcrEngineContract,
  describePdfStructureContract,
  valueOf,
} from '../testing/contracts.js';
import { onePagePdf, textPng } from '../testing/fixtures.js';
import {
  FakeDocumentConverter,
  FakeHtmlRenderer,
  FakeJobSandbox,
  FakeOcrEngine,
  FakePdfStructureTool,
} from './index.js';

const live = { signal: new AbortController().signal };

describe('FakePdfStructureTool', () => {
  describePdfStructureContract(() => new FakePdfStructureTool(), { skipped: false });
});

describe('FakeDocumentConverter', () => {
  describeDocumentConverterContract(() => new FakeDocumentConverter(), { skipped: false });

  describe('offering fewer directions, as a real converter does', () => {
    describeDocumentConverterContract(
      () => new FakeDocumentConverter({ conversions: [{ from: 'txt', to: 'pdf' }, { from: 'pdf', to: 'docx' }] }),
      { skipped: false },
    );
  });

  it('records what it was asked to convert, so a caller can assert on it', async () => {
    const converter = new FakeDocumentConverter();
    await converter.convert({ document: onePagePdf('x'), conversion: { from: 'pdf', to: 'pptx' } }, live);
    expect(converter.requested).toEqual([{ from: 'pdf', to: 'pptx' }]);
  });
});

describe('FakeOcrEngine', () => {
  describeOcrEngineContract(() => new FakeOcrEngine(), () => textPng('HELLO WORLD'), { skipped: false });

  it('lays out the text it was given as paragraphs and lines', async () => {
    const engine = new FakeOcrEngine({ text: 'first line\nsecond line\n\nnext paragraph' });
    const recognition = valueOf(
      await engine.recognize({ image: textPng('HELLO'), format: 'png', languages: ['english'] }, live),
    );
    expect(recognition.paragraphs.map((paragraph) => paragraph.lines.length)).toEqual([2, 1]);
    expect(recognition.text).toBe('first line\nsecond line\n\nnext paragraph');
  });

  it('refuses a language it was not configured with', async () => {
    const engine = new FakeOcrEngine({ languages: ['english'] });
    const outcome = await engine.recognize({ image: textPng('HELLO'), format: 'png', languages: ['urdu'] }, live);
    expect(outcome).toEqual({
      status: 'failed',
      error: { kind: 'InvalidInput', detail: { expectation: 'text-value' } },
    });
  });
});

describe('FakeHtmlRenderer', () => {
  describeHtmlRendererContract(() => new FakeHtmlRenderer(), { skipped: false });

  it('renders an address whose host is allowlisted', async () => {
    const renderer = new FakeHtmlRenderer({ allowedHosts: ['example.com'] });
    const outcome = await renderer.render(
      { source: { kind: 'address', url: 'https://example.com/report' }, pageSize: 'a4', orientation: 'portrait', backgrounds: true }, // config-exempt: test case, an allowlisted address the fake renders without fetching
      live,
    );
    expect(outcome.status).toBe('completed');
  });
});

describe('every fake, told to fail', () => {
  const timeout = createError('Timeout', { limitMs: 120_000 });

  it('fails with exactly the error it was given, after the shared checks pass', async () => {
    const outcomes = await Promise.all([
      new FakePdfStructureTool({ failWith: timeout }).repair({ document: onePagePdf('x') }, live),
      new FakeDocumentConverter({ failWith: timeout }).convert(
        { document: new TextEncoder().encode('x'), conversion: { from: 'txt', to: 'pdf' } },
        live,
      ),
      new FakeOcrEngine({ failWith: timeout }).recognize(
        { image: textPng('HI'), format: 'png', languages: ['english'] },
        live,
      ),
      new FakeHtmlRenderer({ failWith: timeout }).render(
        { source: { kind: 'markup', html: '<p>x</p>' }, pageSize: 'a4', orientation: 'portrait', backgrounds: false },
        live,
      ),
    ]);
    for (const outcome of outcomes) expect(outcome).toEqual({ status: 'failed', error: timeout });
  });

  it('reports the availability it was given', async () => {
    const fake = new FakeOcrEngine({ availability: { available: false, reason: 'missing' } });
    expect(await fake.availability()).toEqual({ available: false, reason: 'missing' });
  });
});

describe('FakeJobSandbox', () => {
  describeJobSandboxContract(() => new FakeJobSandbox(), { skipped: false });

  it('fails a hanging job at its deadline, as the real adapter does', async () => {
    const outcome = await new FakeJobSandbox({ behaviour: 'hang', timeoutMs: 20 }).run(
      { scratch: '/nonexistent', program: { capability: 'isolation', command: [] } },
      { signal: new AbortController().signal },
    );
    expect(outcome).toEqual({ status: 'failed', error: { kind: 'Timeout', detail: { limitMs: 20 } } });
  });

  it('reports a scripted failure', async () => {
    const failWith = createError('EngineFailure', { capability: 'isolation', exitCode: 2 });
    const outcome = await new FakeJobSandbox({ failWith }).run(
      { scratch: '/nonexistent', program: { capability: 'isolation', command: [] } },
      { signal: new AbortController().signal },
    );
    expect(outcome).toEqual({ status: 'failed', error: failWith });
  });
});
