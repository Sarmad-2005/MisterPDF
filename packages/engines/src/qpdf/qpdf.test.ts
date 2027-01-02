/**
 * The qpdf adapter: its failure classifier from what qpdf says, and the adapter against a
 * real qpdf where one is installed.
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { engineHosts } from '../testing/hosts.js';
import { describePdfStructureContract, valueOf } from '../testing/contracts.js';
import { DAMAGE_PAGE_WORDS, DAMAGE_TITLE, damagedPdf, type Damage } from '../testing/damage.js';
import { onePagePdf, stampedPdf, TRUNCATED_PDF } from '../testing/fixtures.js';
import { metadataGraph } from '../testing/graph.js';
import { ALL_PERMISSIONS } from '../capabilities/pdf-structure-tool.js';
import { launch } from '../process/launcher.js';
import { withWorkspace } from '../process/workspace.js';
import { classifyQpdfFailure, QpdfStructureTool } from './qpdf.js';

describe('classifyQpdfFailure', () => {
  it('tells a missing password from a wrong one by whether one was supplied', () => {
    const said = 'qpdf: document.pdf: invalid password\n';
    expect(classifyQpdfFailure(said, false)?.kind).toBe('PasswordRequired');
    expect(classifyQpdfFailure(said, true)?.kind).toBe('PasswordIncorrect');
  });

  it.each([
    ["WARNING: document.pdf: can't find PDF header\n", 'header'],
    ['document.pdf: unable to find trailer dictionary while recovering damaged file\n', 'cross-reference-table'],
    ['document.pdf (object 2 0): /Pages tree is not a valid structure\n', 'page-tree'],
    ['document.pdf (object 5 0): stream decoding error\n', 'stream'],
  ])('reads %j as a corrupt document at stage %s', (said, stage) => {
    expect(classifyQpdfFailure(said, false)).toEqual({ kind: 'CorruptDocument', detail: { stage } });
  });

  it('leaves anything it does not recognise to the catch-all', () => {
    expect(classifyQpdfFailure('qpdf: operation failed for reasons\n', false)).toBeUndefined();
  });
});

const TIMEOUT_MS = 30_000;

for (const host of await engineHosts('pdf-structure')) {
  describe.skipIf(host.executable === undefined)(`QpdfStructureTool, run ${host.name === 'host' ? 'on this machine' : 'in a container'}`, () => {
    let workRoot = '';
    beforeAll(() => {
      workRoot = mkdtempSync(path.join(tmpdir(), 'engines-qpdf-'));
    });
    afterAll(() => rmSync(workRoot, { recursive: true, force: true }));

    const tool = (timeoutMs = TIMEOUT_MS): QpdfStructureTool =>
      new QpdfStructureTool({ launcher: host.launcher(workRoot), executable: host.executable ?? '', workRoot, timeoutMs });

    describePdfStructureContract(() => tool(), { skipped: false, slow: true });

    it('reports itself available', async () => {
      expect((await tool().availability({ signal: new AbortController().signal })).available).toBe(true);
    });

    it('reports a document damaged past recovery as corrupt', async () => {
      const outcome = await tool().repair({ document: TRUNCATED_PDF }, { signal: new AbortController().signal });
      expect(outcome.status === 'failed' ? outcome.error.kind : outcome.status).toBe('CorruptDocument');
    });

    describe('repair (FR-210)', () => {
      const call = (): { signal: AbortSignal } => ({ signal: new AbortController().signal });

      /** What a reader makes of a repaired file: whether it reads clean, and which pages' words it holds. */
      const examined = (document: Uint8Array) =>
        withWorkspace(workRoot, async (directory) => {
          await writeFile(path.join(directory, 'document.pdf'), document);
          const run = (args: readonly string[]) =>
            launch(host.launcher(workRoot), { executable: host.executable ?? '', args, cwd: directory, timeoutMs: TIMEOUT_MS, signal: call().signal });
          const check = await run(['--check', 'document.pdf']);
          const pages = await run(['--show-npages', 'document.pdf']);
          const expanded = await run(['--qdf', '--object-streams=disable', 'document.pdf', 'expanded.pdf']);
          const body = expanded.exitCode === 0 ? (await readFile(path.join(directory, 'expanded.pdf'))).toString('latin1') : '';
          return {
            clean: check.exitCode === 0,
            pages: Number(pages.stdout.trim()),
            words: DAMAGE_PAGE_WORDS.filter((word) => body.includes(`(${word}) Tj`)),
          };
        });

      it('starts from files a reader does not open cleanly', async () => {
        for (const damage of ['stale-offsets', 'shifted', 'no-trailer', 'truncated'] as const) {
          expect((await examined(damagedPdf(damage))).clean, damage).toBe(false);
        }
      }, TIMEOUT_MS);

      it.each<[Damage, number]>([
        ['sound', 3],
        ['stale-offsets', 3],
        ['shifted', 3],
        ['no-trailer', 3],
        ['truncated', 1],
      ])('rebuilds a %s file into one that reads clean, with every page that survived (%d)', async (damage, survivors) => {
        const repaired = valueOf(await tool().repair({ document: damagedPdf(damage) }, call()));
        expect(await examined(repaired)).toEqual({ clean: true, pages: survivors, words: DAMAGE_PAGE_WORDS.slice(0, survivors) });
      }, TIMEOUT_MS);

      it('keeps the document\u2019s own title where its trailer survived, and adds nothing of its own (FR-800 to FR-802)', async () => {
        for (const damage of ['sound', 'stale-offsets', 'shifted'] as const) {
          const after = await metadataGraph(host.launcher(workRoot), host.executable ?? '', workRoot, valueOf(await tool().repair({ document: damagedPdf(damage) }, call())));
          expect(after.info, damage).toEqual({ '/Title': `u:${DAMAGE_TITLE}` });
          expect(after.catalogHasMetadata, damage).toBe(false);
        }
      }, TIMEOUT_MS);

      it('calls a file with nothing to rebuild corrupt, rather than return an empty document', async () => {
        const outcome = await tool().repair({ document: damagedPdf('unrecoverable') }, call());
        expect(outcome.status === 'failed' ? outcome.error.kind : outcome.status).toBe('CorruptDocument');
      }, TIMEOUT_MS);

      it('asks for the password of an encrypted file, as every other operation does', async () => {
        const locked = valueOf(
          await tool().encrypt({ document: stampedPdf(), openPassword: 'open sesame', permissionsPassword: 'owner', permissions: ALL_PERMISSIONS }, call()),
        );
        const outcome = await tool().repair({ document: locked }, call());
        expect(outcome.status === 'failed' ? outcome.error.kind : outcome.status).toBe('PasswordRequired');
      }, TIMEOUT_MS);
    });

    describe('removeProvenance (FR-800 to FR-802)', () => {
      const call = (): { signal: AbortSignal } => ({ signal: new AbortController().signal });
      const graph = (document: Uint8Array) => metadataGraph(host.launcher(workRoot), host.executable ?? '', workRoot, document);

      it('starts from a document that does carry a producer, dates, XMP and a private trailer entry', async () => {
        const before = await graph(stampedPdf());
        expect(Object.keys(before.info ?? {})).toEqual(expect.arrayContaining(['/Producer', '/Creator', '/CreationDate', '/ModDate']));
        expect(before.catalogHasMetadata).toBe(true);
        expect(before.trailerKeys).toContain('/DocChecksum');
      }, TIMEOUT_MS);

      it('removes the producer, the creating application, both dates, the XMP packet and the private trailer entry', async () => {
        const after = await graph(valueOf(await tool().removeProvenance({ document: stampedPdf() }, call())));
        expect(after.info).toEqual({ '/Title': 'u:Quarterly Report', '/Author': 'u:Ayesha Khan' });
        expect(after.catalogHasMetadata).toBe(false);
        expect(after.anyXmpStream).toBe(false);
        expect(after.anyPageMetadata).toBe(false);
        expect(after.trailerKeys.filter((key) => key !== '/ID')).toEqual(['/Info', '/Root', '/Size']);
      }, TIMEOUT_MS);

      it('refuses a document that is not a PDF, rather than passing it through', async () => {
        const outcome = await tool().removeProvenance({ document: TRUNCATED_PDF }, call());
        expect(outcome.status).toBe('failed');
      }, TIMEOUT_MS);
    });

    describe('information (FR-800)', () => {
      const call = (): { signal: AbortSignal } => ({ signal: new AbortController().signal });

      it('reads the document’s own title, author and dates, and not the software that made it', async () => {
        expect(valueOf(await tool().information({ document: stampedPdf() }, call()))).toEqual({
          title: 'Quarterly Report',
          author: 'Ayesha Khan',
          created: '2027-01-01T12:00:00Z',
          modified: '2027-01-01T12:00:00Z',
        });
      }, TIMEOUT_MS);

      it('reads a document with no information dictionary as one with no properties', async () => {
        expect(valueOf(await tool().information({ document: onePagePdf('bare') }, call()))).toEqual({});
      }, TIMEOUT_MS);

      it('reports a document protected by an opening password as needing it', async () => {
        const locked = valueOf(
          await tool().encrypt({ document: stampedPdf(), openPassword: 'open sesame', permissionsPassword: 'owner', permissions: ALL_PERMISSIONS }, call()),
        );
        const outcome = await tool().information({ document: locked }, call());
        expect(outcome.status === 'failed' ? outcome.error.kind : outcome.status).toBe('PasswordRequired');
      }, TIMEOUT_MS);

      it('reports a damaged document as corrupt', async () => {
        const outcome = await tool().information({ document: TRUNCATED_PDF }, call());
        expect(outcome.status === 'failed' ? outcome.error.kind : outcome.status).toBe('CorruptDocument');
      }, TIMEOUT_MS);
    });

    it('leaves no working files behind', () => {
      expect(readdirSync(workRoot)).toEqual([]);
    });
  });
}
