/**
 * The LibreOffice adapter: what it offers, and the adapter against a real LibreOffice
 * where one is installed.
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OFFICE_FORMATS } from '../capabilities/document-converter.js';
import type { W3cDate } from '../capabilities/document-properties.js';
import { HOST_LAUNCHER } from '../process/host.js';
import { engineHosts } from '../testing/hosts.js';
import { describeDocumentConverterContract, valueOf } from '../testing/contracts.js';
import { isPdf, onePagePdf } from '../testing/fixtures.js';
import { DESCRIBING_PARTS, packageParts } from '../testing/packages.js';
import { LIBREOFFICE_CONVERSIONS, LibreOfficeConverter } from './libreoffice.js';

describe('what LibreOffice is offered for', () => {
  it('converts every office format to PDF (FR-202, FR-204, FR-206)', () => {
    for (const from of OFFICE_FORMATS) expect(LIBREOFFICE_CONVERSIONS).toContainEqual({ from, to: 'pdf' });
  });

  it('converts PDF to Word and PowerPoint (FR-201, FR-205), and not to a spreadsheet (FR-203)', () => {
    expect(LIBREOFFICE_CONVERSIONS).toContainEqual({ from: 'pdf', to: 'docx' });
    expect(LIBREOFFICE_CONVERSIONS).toContainEqual({ from: 'pdf', to: 'pptx' });
    expect(LIBREOFFICE_CONVERSIONS).not.toContainEqual({ from: 'pdf', to: 'xlsx' });
  });

  it('refuses PDF to spreadsheet without starting anything', async () => {
    const converter = new LibreOfficeConverter({ launcher: HOST_LAUNCHER, executable: '/nonexistent', workRoot: '/nonexistent', timeoutMs: 1 });
    const outcome = await converter.convert(
      { document: onePagePdf('table'), conversion: { from: 'pdf', to: 'xlsx' } },
      { signal: new AbortController().signal },
    );
    expect(outcome.status === 'failed' ? outcome.error.kind : outcome.status).toBe('UnsupportedFormat');
  });

  it('reports a program that is not there as an engine failure, never by throwing', async () => {
    const workRoot = mkdtempSync(path.join(tmpdir(), 'engines-missing-'));
    try {
      const converter = new LibreOfficeConverter({
        launcher: HOST_LAUNCHER,
        executable: path.join(workRoot, 'absent'), workRoot, timeoutMs: 5_000 });
      const outcome = await converter.convert(
        { document: new TextEncoder().encode('x'), conversion: { from: 'txt', to: 'pdf' } },
        { signal: new AbortController().signal },
      );
      expect(outcome).toEqual({
        status: 'failed',
        error: { kind: 'EngineFailure', detail: { capability: 'office-conversion', exitCode: null } },
      });
      expect(await converter.availability({ signal: new AbortController().signal })).toEqual({
        available: false,
        reason: 'missing',
      });
      expect(readdirSync(workRoot)).toEqual([]);
    } finally {
      rmSync(workRoot, { recursive: true, force: true });
    }
  });
});

const TIMEOUT_MS = 120_000;

for (const host of await engineHosts('office-conversion')) {
  describe.skipIf(host.executable === undefined)(`LibreOfficeConverter, run ${host.name === 'host' ? 'on this machine' : 'in a container'}`, () => {
    let workRoot = '';
    beforeAll(() => {
      workRoot = mkdtempSync(path.join(tmpdir(), 'engines-office-'));
    });
    afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

    const converter = (): LibreOfficeConverter =>
      new LibreOfficeConverter({ launcher: host.launcher(workRoot), executable: host.executable ?? '', workRoot, timeoutMs: TIMEOUT_MS });

    describeDocumentConverterContract(converter, { skipped: false, slow: true });

    it('reports itself available', async () => {
      expect(await converter().availability({ signal: new AbortController().signal })).toMatchObject({ available: true });
    }, TIMEOUT_MS);

    it('converts a CSV of Urdu text to a PDF', async () => {
      const outcome = await converter().convert(
        { document: new TextEncoder().encode('شہر,آبادی\nلاہور,1\n'), conversion: { from: 'csv', to: 'pdf' } },
        { signal: new AbortController().signal },
      );
      expect(isPdf(valueOf(outcome))).toBe(true);
    }, TIMEOUT_MS);

    it('writes a presentation from a PDF that names no software, dates nothing, and carries the properties it was given (FR-205, FR-800 to FR-802)', async () => {
      const outcome = await converter().convert(
        {
          document: onePagePdf('first slide'),
          conversion: { from: 'pdf', to: 'pptx' },
          properties: { title: 'Quarterly Review', author: 'Ayesha Khan', created: '2024-03-05T09:00:00Z' as W3cDate },
        },
        { signal: new AbortController().signal },
      );
      const parts = packageParts(valueOf(outcome));
      expect([...parts.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(1);
      expect(parts.get('ppt/slides/slide1.xml')?.content.toString()).toContain('first slide');
      const core = parts.get('docProps/core.xml')?.content.toString() ?? '';
      expect(core).toContain('<dc:title>Quarterly Review</dc:title>');
      expect(core).toContain('<dc:creator>Ayesha Khan</dc:creator>');
      expect(core).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2024-03-05T09:00:00Z</dcterms:created>');
      expect(core).not.toContain('dcterms:modified');
      for (const [name, part] of parts) {
        if (DESCRIBING_PARTS.test(name)) expect(part.content.toString(), name).not.toMatch(/libreoffice|soffice|<Application>|<AppVersion>/i);
        expect([name, part.time, part.date]).toEqual([name, 0, 33]);
      }
    }, TIMEOUT_MS);

    it('leaves no working files behind', () => {
      expect(readdirSync(workRoot)).toEqual([]);
    });
  });
}
