/**
 * The Docling layout reader, in the layout image — FR-201, FR-203, FR-227.
 *
 * Each case FR-203 owes is a document drawn here with a ruled table in it: a clean one, one
 * with tables on two pages, one with a picture beside its table, one with no table at all, a
 * password-protected one, a damaged one, and one past the page limit. What Docling reads is
 * then made into a workbook by `office/tables.ts` and `office/workbook.ts`, and that workbook
 * is opened by openpyxl, a spreadsheet reader that is not this code, inside the same image:
 * the proof that a reader accepts the file, and that the figures arrive as numbers.
 *
 * PDF to Word (FR-201) reads the same documents reflowed: every heading, paragraph and table
 * kept in order, the running footer and page numbers left out, pictures embedded as data.
 *
 * Container-only: the program is the layout image's own. CI fails this suite if it skips
 * (`scripts/check-required-suites.mjs`).
 */

import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { NO_PROPERTIES } from '../capabilities/document-properties.js';
import type { EngineOutcome } from '../capabilities/engine.js';
import type { RecognisedTable } from '../capabilities/layout-reader.js';
import { ALL_PERMISSIONS } from '../capabilities/pdf-structure-tool.js';
import { sheetTables } from '../office/tables.js';
import { workbookOf } from '../office/workbook.js';
import { launch } from '../process/launcher.js';
import { QpdfStructureTool } from '../qpdf/qpdf.js';
import { engineHosts } from '../testing/hosts.js';
import { tablePdf } from '../testing/tables.js';
import { DoclingLayoutEngine, tablesIn } from './docling.js';

const TIMEOUT_MS = 120_000; // config-exempt: bound on a container test, the job deadline
const MAX_PAGES = 4; // config-exempt: the page limit under test, below a real deployment's

const layoutHost = (await engineHosts('layout-analysis')).find((host) => host.name === 'container');
const structureHost = (await engineHosts('pdf-structure')).find((host) => host.name === 'container');

const call = () => ({ signal: new AbortController().signal });

function valueOf<T>(outcome: EngineOutcome<T>): T {
  if (outcome.status !== 'completed') throw new Error(`expected completed, got ${JSON.stringify(outcome)}`);
  return outcome.value;
}

/** The table's text as rows, empty where no cell starts: what a reader of the table sees. */
function grid(table: RecognisedTable): string[][] {
  const rows = Array.from({ length: table.rows }, () => new Array<string>(table.columns).fill(''));
  for (const cell of table.cells) {
    const row = rows[cell.row];
    if (row !== undefined) row[cell.column] = cell.text.replace(/\s+/g, ' ').trim();
  }
  return rows;
}

/** A report's table: a label column and three columns of figures, as H.4.1 has. */
const REPORT_ROWS: readonly (readonly string[])[] = [
  ['Item', 'Dec 30, 2026', 'Change', 'Year to date'],
  ['Reserve Bank credit', '6,708,958', '+ 22,434', '-173,926'],
  ['Securities held outright', '6,102,377', '-1,024', '12.5%'],
  ['Repurchase agreements', '0', '396', '(1,200)'],
  ['Loans', '7,211', '-38', '3.25'],
];

const OTHER_ROWS: readonly (readonly string[])[] = [
  ['Region', 'Units', 'Share'],
  ['North', '1,204', '41.5%'],
  ['South', '987', '34.0%'],
  ['East', '712', '24.5%'],
];

describe('the program\u2019s result, read', () => {
  const cell = { row: 0, column: 0, rowSpan: 1, columnSpan: 1, text: 'x', header: false };

  it('is taken as it is when every part of it checks out', () => {
    expect(tablesIn({ tables: [{ page: 2, rows: 1, columns: 1, cells: [cell] }] })).toEqual([{ pageNumber: 2, rows: 1, columns: 1, cells: [cell] }]);
    expect(tablesIn({ tables: [] })).toEqual([]);
  });

  it.each([
    ['no tables list', {}],
    ['a page of zero', { tables: [{ page: 0, rows: 1, columns: 1, cells: [cell] }] }],
    ['a cell outside its table', { tables: [{ page: 1, rows: 1, columns: 1, cells: [{ ...cell, column: 1 }] }] }],
    ['a span past the edge', { tables: [{ page: 1, rows: 1, columns: 1, cells: [{ ...cell, rowSpan: 2 }] }] }],
    ['a span of zero', { tables: [{ page: 1, rows: 1, columns: 1, cells: [{ ...cell, columnSpan: 0 }] }] }],
    ['text that is not text', { tables: [{ page: 1, rows: 1, columns: 1, cells: [{ ...cell, text: 7 }] }] }],
    ['a header flag that is not one', { tables: [{ page: 1, rows: 1, columns: 1, cells: [{ ...cell, header: 'yes' }] }] }],
  ])('is refused whole for %s', (_what, described) => {
    expect(tablesIn(described)).toBeUndefined();
  });
});

describe.skipIf(layoutHost?.executable === undefined || structureHost?.executable === undefined)('Docling layout reader, in a container', () => {
  const workRoot = mkdtempSync(path.join(tmpdir(), 'docling-suite-'));
  afterAll(() => rmSync(workRoot, { recursive: true, force: true }));
  const launcher = layoutHost?.launcher(workRoot) ?? ({} as never);
  const reader = (maxPages = { tables: MAX_PAGES, reflow: MAX_PAGES }) =>
    new DoclingLayoutEngine({ launcher, executable: layoutHost?.executable ?? '', workRoot, timeoutMs: TIMEOUT_MS, maxPages, threads: 2 });

  /** The workbook as openpyxl reads it: each sheet's name and its cells' values, typed. */
  async function readBack(book: Uint8Array): Promise<Record<string, unknown[][]>> {
    const directory = mkdtempSync(path.join(workRoot, 'read-'));
    try {
      writeFileSync(path.join(directory, 'book.xlsx'), book);
      const script = [
        'import json, sys, openpyxl',
        'book = openpyxl.load_workbook(sys.argv[1])',
        'print(json.dumps({s.title: [[c.value for c in row] for row in s.iter_rows()] for s in book.worksheets}))',
      ].join('\n');
      const result = await launch(launcher, { executable: '/usr/local/bin/python3', args: ['-I', '-c', script, 'book.xlsx'], cwd: directory, timeoutMs: TIMEOUT_MS, signal: call().signal });
      expect(result.exitCode, result.stderr).toBe(0);
      return JSON.parse(result.stdout) as Record<string, unknown[][]>;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  it('reports the Docling version it runs', async () => {
    expect(await reader().availability(call())).toMatchObject({ available: true, version: expect.stringMatching(/^2\./) });
  }, TIMEOUT_MS);

  it('reads a report\u2019s table cell for cell, and the workbook made of it opens with figures as numbers', async () => {
    const document = tablePdf([{ heading: 'Factors affecting reserve balances', rows: REPORT_ROWS, paragraph: 'Figures are in millions of dollars.' }]);
    const tables = valueOf(await reader().tables({ document }, call()));
    expect(tables).toHaveLength(1);
    const [table] = tables;
    expect(table?.pageNumber).toBe(1);
    expect(table === undefined ? [] : grid(table)).toEqual(REPORT_ROWS);
    // Whether the first row is flagged a header is the model's judgement, and it does not make
    // it on a drawn table, where it does on the real report OI-04 measured. Not asserted here.

    const book = workbookOf({ tables: sheetTables(tables), sheetNames: ['Page 1 table 1'], properties: NO_PROPERTIES });
    expect(await readBack(book)).toEqual({
      'Page 1 table 1': [
        ['Item', 'Dec 30, 2026', 'Change', 'Year to date'],
        ['Reserve Bank credit', 6_708_958, 22_434, -173_926],
        ['Securities held outright', 6_102_377, -1024, 0.125],
        ['Repurchase agreements', 0, 396, -1200],
        ['Loans', 7211, -38, 3.25],
      ],
    });
  }, TIMEOUT_MS);

  it('reads tables on two pages as two tables, in order, each with its page', async () => {
    const document = tablePdf([
      { heading: 'Balances', rows: REPORT_ROWS },
      { heading: 'Units by region', rows: OTHER_ROWS },
    ]);
    const tables = valueOf(await reader().tables({ document }, call()));
    expect(tables.map((table) => [table.pageNumber, table.rows, table.columns])).toEqual([
      [1, 5, 4],
      [2, 4, 3],
    ]);
    expect(grid(tables[1] ?? { pageNumber: 0, rows: 0, columns: 0, cells: [] })).toEqual(OTHER_ROWS);
  }, TIMEOUT_MS);

  it('reads the table beside a picture, and does not read the picture as one', async () => {
    const document = tablePdf([{ heading: 'Units by region', picture: true, rows: OTHER_ROWS, paragraph: 'The chart above shows the same units.' }]);
    const tables = valueOf(await reader().tables({ document }, call()));
    expect(tables.map(grid)).toEqual([OTHER_ROWS]);
  }, TIMEOUT_MS);

  it('finds no table in a document that has none, and says so with an empty list', async () => {
    const document = tablePdf([{ heading: 'A letter', rows: [], paragraph: 'Thank you for your order, which will arrive on Tuesday.' }]);
    expect(valueOf(await reader().tables({ document }, call()))).toEqual([]);
  }, TIMEOUT_MS);

  it('refuses a document past its page limit before loading a model', async () => {
    const document = tablePdf(Array.from({ length: MAX_PAGES + 1 }, () => ({ rows: OTHER_ROWS })));
    const started = Date.now();
    expect(await reader().tables({ document }, call())).toEqual({
      status: 'failed',
      error: { kind: 'UnsupportedFormat', detail: { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' } },
    });
    // The models take seconds to load; a refusal decided from the page count does not wait for them.
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS / 4);
  }, TIMEOUT_MS);

  it('holds each operation to its own page limit, as PDF to Word and PDF to Excel are configured apart', async () => {
    const document = tablePdf([{ rows: OTHER_ROWS }, { rows: OTHER_ROWS }]);
    const tooMany = { status: 'failed', error: { kind: 'UnsupportedFormat', detail: { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' } } };
    expect(await reader({ tables: 1, reflow: MAX_PAGES }).tables({ document }, call())).toEqual(tooMany);
    expect(await reader({ tables: MAX_PAGES, reflow: 1 }).reflow({ document }, call())).toEqual(tooMany);
  }, TIMEOUT_MS);

  it('calls a document it cannot open corrupt, and an encrypted one locked', async () => {
    const garbage = new TextEncoder().encode('%PDF-1.7\nnot really a document\n');
    expect(await reader().tables({ document: garbage }, call())).toEqual({
      status: 'failed',
      error: { kind: 'CorruptDocument', detail: { stage: 'header' } },
    });
    const structure = new QpdfStructureTool({
      launcher: structureHost?.launcher(workRoot) ?? ({} as never),
      executable: structureHost?.executable ?? '',
      workRoot,
      timeoutMs: TIMEOUT_MS,
    });
    const locked = valueOf(
      await structure.encrypt(
        { document: tablePdf([{ rows: OTHER_ROWS }]), openPassword: 'open sesame', permissionsPassword: 'owner', permissions: ALL_PERMISSIONS },
        call(),
      ),
    );
    expect(await reader().tables({ document: locked }, call())).toEqual({
      status: 'failed',
      error: { kind: 'PasswordRequired', detail: {} },
    });
  }, TIMEOUT_MS);

  describe('reflowing a document as HTML, for PDF to Word (FR-201)', () => {
    const decoder = new TextDecoder();
    const reflowed = async (document: Uint8Array): Promise<string> => decoder.decode(valueOf(await reader().reflow({ document }, call())));
    const FOOTER = 'Acme quarterly report';
    const pages = [
      { heading: 'Section 1 Balances', rows: REPORT_ROWS, paragraph: 'Figures are in millions of dollars.', footer: FOOTER, pageNumber: true },
      { heading: 'Section 2 Regions', picture: true, rows: OTHER_ROWS, paragraph: 'The chart above shows the same units.', footer: FOOTER, pageNumber: true },
      { heading: 'Section 3 Outlook', rows: [], paragraph: 'Thank you for reading, and see you next quarter.', footer: FOOTER, pageNumber: true },
    ] as const;

    it('keeps every heading, paragraph and table\u2019s words, in reading order, and leaves out the running footer and page numbers', async () => {
      const html = await reflowed(tablePdf(pages));
      const text = html.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const order = ['Section 1 Balances', 'Reserve Bank credit', 'Figures are in millions', 'Section 2 Regions', 'North', 'The chart above', 'Section 3 Outlook', 'Thank you for reading'];
      for (const words of order) expect(text, words).toContain(words);
      const positions = order.map((words) => text.indexOf(words));
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      // The first page's table arrives as a table. The second's is read as a picture when the
      // page has a footer (it is found without one, above): its words are kept, in order, as
      // a paragraph under the picture, which is the loss OI-04 records rather than a silent one.
      expect(html).toMatch(/<table>.*Reserve Bank credit.*<\/table>/s);
      for (const words of ['Region', '1,204', '41.5%', 'East', '24.5%']) expect(text, words).toContain(words);
      expect(html).not.toContain(FOOTER);
      expect(html).not.toMatch(/<(p|li|h\d)>\s*\d+\s*<\//);
      expect(text.trim().endsWith('see you next quarter.')).toBe(true);
    }, TIMEOUT_MS);

    it('embeds its pictures as data, refers to nothing outside itself, and names no software', async () => {
      const html = await reflowed(tablePdf(pages));
      const sources = [...html.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)].map((match) => match[1] ?? '');
      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) expect(source.slice(0, 22)).toBe('data:image/png;base64,');
      expect(html).not.toMatch(/<(link|script|iframe)\b|\ssrc="(?!data:)|url\(/i);
      expect(html).not.toMatch(/docling|<meta name="generator"/i);
      expect(html).toContain('<title></title>');
    }, TIMEOUT_MS);

    it('refuses past its page limit, and calls a damaged document corrupt, as tables does', async () => {
      expect(await reader().reflow({ document: tablePdf(Array.from({ length: MAX_PAGES + 1 }, () => ({ rows: OTHER_ROWS }))) }, call())).toEqual({
        status: 'failed',
        error: { kind: 'UnsupportedFormat', detail: { detected: 'pdf', accepted: ['pdf'], feature: 'too-many-pages' } },
      });
      expect(await reader().reflow({ document: new TextEncoder().encode('%PDF-1.7\nnot really a document\n') }, call())).toEqual({
        status: 'failed',
        error: { kind: 'CorruptDocument', detail: { stage: 'header' } },
      });
    }, TIMEOUT_MS);
  });

  it('answers a cancelled request as aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await reader().tables({ document: tablePdf([{ rows: OTHER_ROWS }]) }, { signal: controller.signal })).toEqual({ status: 'aborted' });
  }, TIMEOUT_MS);

  it('leaves no working files behind', () => {
    expect(readdirSync(workRoot)).toEqual([]);
  });
});
