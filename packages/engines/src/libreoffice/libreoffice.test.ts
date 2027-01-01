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
import { isPdf, onePagePdf, textPng } from '../testing/fixtures.js';
import { DESCRIBING_PARTS, packageParts } from '../testing/packages.js';
import { metadataGraph } from '../testing/graph.js';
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

  it('imports HTML as Word, the second half of PDF to Word (FR-201), and HTML to nothing else', () => {
    expect(LIBREOFFICE_CONVERSIONS.filter((conversion) => conversion.from === 'html')).toEqual([{ from: 'html', to: 'docx' }]);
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

    it('imports reflowed HTML as an ordinary Word document: headings, a table, an embedded picture, and the properties it was given (FR-201, FR-800 to FR-802)', async () => {
      const picture = Buffer.from(textPng('chart')).toString('base64');
      const html = [
        '<!DOCTYPE html><html><head><meta charset="UTF-8"/><title></title>',
        '<style>body { font-family: Calibri; font-size: 11pt; } th, td { border: 1px solid #000000; }</style></head><body>',
        '<h2>Balances</h2><p>Figures are in millions.</p>',
        '<table><tbody><tr><th>Item</th><th>Units</th></tr><tr><td>North</td><td>1,204</td></tr></tbody></table>',
        `<figure><img src="data:image/png;base64,${picture}"></figure>`,
        '<ul><li>First point</li><li>Second point</li></ul>',
        '<p>\u0644\u0627\u06c1\u0648\u0631</p></body></html>',
      ].join('');
      const outcome = await converter().convert(
        {
          document: new TextEncoder().encode(html),
          conversion: { from: 'html', to: 'docx' },
          properties: { title: 'Quarterly Review', author: 'Ayesha Khan', created: '2024-03-05T09:00:00Z' as W3cDate },
        },
        { signal: new AbortController().signal },
      );
      const parts = packageParts(valueOf(outcome));
      const body = parts.get('word/document.xml')?.content.toString() ?? '';
      for (const words of ['Balances', 'Figures are in millions.', 'North', '1,204', 'First point', '\u0644\u0627\u06c1\u0648\u0631']) expect(body, words).toContain(words);
      expect(body).toContain('<w:tbl>');
      expect(body).toMatch(/<w:pStyle w:val="Heading2"\/>/);
      // A web-layout document would open in Word's web view; an ordinary one has no such setting.
      expect(parts.get('word/settings.xml')?.content.toString() ?? '').not.toContain('w:view w:val="web"');
      expect([...parts.keys()].filter((name) => name.startsWith('word/media/'))).toHaveLength(1);
      const core = parts.get('docProps/core.xml')?.content.toString() ?? '';
      expect(core).toContain('<dc:title>Quarterly Review</dc:title>');
      expect(core).toContain('<dc:creator>Ayesha Khan</dc:creator>');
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

/**
 * The fonts the engines image draws with (OI-04, finding 3). A converter substitutes a font
 * the host lacks without a word, so what a document asked for and what the PDF was drawn
 * in are read separately: the request from the document, the answer from the PDF's object
 * graph. Only in the image, because the image is what decides.
 */
const office = (await engineHosts('office-conversion')).find((host) => host.name === 'container');
const structure = (await engineHosts('pdf-structure')).find((host) => host.name === 'container');

describe.skipIf(office?.executable === undefined || structure?.executable === undefined)('the engines image’s fonts', () => {
  let workRoot = '';
  beforeAll(() => {
    workRoot = mkdtempSync(path.join(tmpdir(), 'engines-fonts-'));
  });
  afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

  /** The font families a PDF made from `rtf` was drawn in, without their style: `Carlito`, not `Carlito-Regular`. */
  async function drawnIn(rtf: string): Promise<readonly string[]> {
    const converter = new LibreOfficeConverter({
      launcher: office?.launcher(workRoot) ?? HOST_LAUNCHER,
      executable: office?.executable ?? '',
      workRoot,
      timeoutMs: TIMEOUT_MS,
    });
    const pdf = valueOf(await converter.convert({ document: new TextEncoder().encode(rtf), conversion: { from: 'rtf', to: 'pdf' } }, { signal: new AbortController().signal }));
    const { fonts } = await metadataGraph(structure?.launcher(workRoot) ?? HOST_LAUNCHER, structure?.executable ?? '', workRoot, pdf);
    return [...new Set(fonts.map((font) => font.replace(/-[A-Za-z]+$/, '')))];
  }

  it('draws Office’s fonts in metric-compatible ones, so lines break where their author saw them break', async () => {
    const fonts = await drawnIn(
      '{\\rtf1\\ansi{\\fonttbl{\\f0 Calibri;}{\\f1 Cambria;}{\\f2 Arial;}{\\f3 Times New Roman;}{\\f4 Courier New;}}' +
        '\\f0 calibri\\par\\f1 cambria\\par\\f2 arial\\par\\f3 times\\par\\f4 courier\\par}',
    );
    expect(fonts).toEqual(['Caladea', 'Carlito', 'LiberationMono', 'LiberationSans', 'LiberationSerif']);
  }, TIMEOUT_MS);

  const urdu = [...'پاکستان کی رپورٹ'].map((character) => `\\u${String(character.codePointAt(0) ?? 0)}?`).join('');
  const urduIn = (font: string): string => `{\\rtf1\\ansi{\\fonttbl{\\f0\\fcharset178 ${font};}}\\f0\\rtlch\\lang1056 ${urdu}\\par}`;

  it('draws Urdu set in a Nastaliq font the image lacks in Noto Nastaliq Urdu, as most Urdu documents name one', async () => {
    const fonts = await drawnIn(urduIn('Jameel Noori Nastaleeq'));
    expect(fonts).toContain('NotoNastaliqUrdu');
    expect(fonts).not.toContain('NotoKufiArabic');
  }, TIMEOUT_MS);

  it('draws Urdu in Nastaliq whatever font it names, not in the first face that covers Arabic script', async () => {
    const fonts = await drawnIn(urduIn('A Font Nobody Has'));
    expect(fonts).toContain('NotoNastaliqUrdu');
    expect(fonts).not.toContain('NotoKufiArabic');
  }, TIMEOUT_MS);
});
