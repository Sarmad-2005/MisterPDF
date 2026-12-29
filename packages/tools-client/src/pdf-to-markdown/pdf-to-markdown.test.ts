/**
 * PDF to Markdown — FR-124.
 *
 * Structure is inferred from how text looks, so each rule is tested with a document drawn to
 * look exactly one way, through the real pdf.js — the faces and sizes it reports are the
 * evidence the inference runs on, and a stub would be testing a document nobody can make.
 */

import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';

import type { ToolOutput } from '@misterpdf/core';

import { encryptedPdf, notAPdf, onePixelJpg, truncatedPdf } from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import type { TextDocumentOpener } from '../text/extract.js';
import { BODY, article, imageOnlyPdf } from '../text/fixtures.js';
import { pdfToMarkdown, runPdfToMarkdown } from './pdf-to-markdown.js';

async function run(bytes: Uint8Array, name = 'report.pdf'): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return pdfToMarkdown.run(inputOf([document_(bytes, name)]), {}, ctx);
}

async function markdownOf(bytes: Uint8Array): Promise<string> {
  return new TextDecoder().decode((await run(bytes)).documents[0]?.bytes);
}

type Font = 'regular' | 'bold' | 'mono';

/** Lines on one page, each with a face and size, drawn downward with the given gap before each. */
async function drawn(
  lines: readonly { readonly text: string; readonly font?: Font; readonly size?: number; readonly gap?: number; readonly x?: number }[],
): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  const fonts = {
    regular: await document.embedFont(StandardFonts.Helvetica),
    bold: await document.embedFont(StandardFonts.HelveticaBold),
    mono: await document.embedFont(StandardFonts.Courier),
  };
  const page = document.addPage([400, 600]);
  let y = 560;
  for (const line of lines) {
    const size = line.size ?? 11;
    y -= line.gap ?? 0;
    page.drawText(line.text, { x: line.x ?? 40, y, size, font: fonts[line.font ?? 'regular'] });
    y -= size + 3;
  }
  return document.save();
}

describe('happy path', () => {
  it('returns one Markdown file named after the document', async () => {
    const output = await run(await article(), 'q3.pdf');
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.format).toBe('md');
    expect(output.documents[0]?.suggestedName).toBe('q3.md');
  });

  it('recovers headings, paragraphs, lists and code from the article', async () => {
    expect(await markdownOf(await article())).toBe(
      [
        '# Quarterly report',
        '## Summary',
        BODY.first.join(' '),
        BODY.second.join(' '),
        '*Noted in passing.*',
        '## Risks',
        '- Supplier delay on the new line\n- Currency exposure',
        '1. Agree the hedge\n2. Review in March',
        '```\ntotal = sum(costs)\n```',
      ].join('\n\n') + '\n',
    );
  });
});

describe('headings', () => {
  it('ranks the larger sizes, largest first', async () => {
    const markdown = await markdownOf(
      await drawn([
        { text: 'Title', size: 28 },
        { text: 'Part', size: 20, gap: 10 },
        { text: 'Section', size: 15, gap: 10 },
        { text: 'body text that is the most common size here', gap: 10 },
        { text: 'and more of it so it outweighs the rest' },
      ]),
    );
    expect(markdown.split('\n\n').slice(0, 3)).toEqual(['# Title', '## Part', '### Section']);
  });

  it('takes a short bold line at body size as a heading below the sized ones', async () => {
    const markdown = await markdownOf(
      await drawn([
        { text: 'Title', size: 22 },
        { text: 'Payment terms', font: 'bold', gap: 12 },
        { text: 'invoices are due within thirty days of issue', gap: 6 },
      ]),
    );
    expect(markdown).toContain('# Title\n\n## Payment terms\n\ninvoices are due');
  });

  it('does not make a bold sentence a heading', async () => {
    const markdown = await markdownOf(
      await drawn([
        { text: 'this whole line is bold.', font: 'bold' },
        { text: 'and this one is not', gap: 12 },
      ]),
    );
    expect(markdown).toContain('**this whole line is bold.**');
    expect(markdown).not.toContain('#');
  });

  it('does not make a long paragraph in large type a heading', async () => {
    const big = Array.from({ length: 5 }, (_unused, index) => ({ text: `large print line ${index}`, size: 16 }));
    const markdown = await markdownOf(await drawn([...big, { text: 'small body', gap: 12 }, { text: 'more small body text, the most of any' }]));
    expect(markdown).not.toMatch(/^#/m);
  });
});

describe('lists, paragraphs and code', () => {
  it('continues a wrapped list item rather than starting a paragraph', async () => {
    const markdown = await markdownOf(
      await drawn([
        { text: '\u2022 first item that wraps' },
        { text: 'onto a second line', x: 52 },
        { text: '\u2022 second item' },
      ]),
    );
    expect(markdown).toBe('- first item that wraps onto a second line\n- second item\n');
  });

  it('keeps the document’s numbers on an ordered list', async () => {
    const markdown = await markdownOf(await drawn([{ text: '3) third' }, { text: '4) fourth' }]));
    expect(markdown).toBe('3. third\n4. fourth\n');
  });

  it('mends a word hyphenated across a line break', async () => {
    const markdown = await markdownOf(await drawn([{ text: 'an exam-' }, { text: 'ple of mending' }]));
    expect(markdown).toBe('an example of mending\n');
  });

  it('keeps a code block’s lines and indentation', async () => {
    const markdown = await markdownOf(
      await drawn([
        { text: 'if (ready) {', font: 'mono', size: 10 },
        { text: 'start();', font: 'mono', size: 10, x: 40 + 4 * 6 },
        { text: '}', font: 'mono', size: 10 },
      ]),
    );
    expect(markdown).toBe('```\nif (ready) {\n    start();\n}\n```\n');
  });
});

describe('escaping', () => {
  it('escapes text that would otherwise become Markdown', async () => {
    const markdown = await markdownOf(
      await drawn([
        { text: '# not a heading' },
        { text: 'a *starred* and _under_ word', gap: 12 },
        { text: '1999. a year, not an item', gap: 12 },
        { text: 'a <tag> and [link](x)', gap: 12 },
      ]),
    );
    const blocks = markdown.trim().split('\n\n');
    expect(blocks[0]).toBe('\\# not a heading');
    expect(blocks[1]).toBe('a \\*starred\\* and \\_under\\_ word');
    expect(blocks[2]).toBe('1999\\. a year, not an item');
    expect(blocks[3]).toBe('a \\<tag\\> and \\[link\\](x)');
  });

  it('fences code with more backticks than it contains', async () => {
    const markdown = await markdownOf(await drawn([{ text: 'echo ```done```', font: 'mono' }]));
    expect(markdown).toBe('````\necho ```done```\n````\n');
  });
});

describe('what it refuses', () => {
  it('refuses a malformed PDF as damaged', async () => {
    expect((await refusalOf(pdfToMarkdown, inputOf([document_(notAPdf())]), {}))?.kind).toBe('CorruptDocument');
    const truncated = await refusalOf(pdfToMarkdown, inputOf([document_(await truncatedPdf(0.3))]), {});
    expect(truncated?.kind).toBeDefined();
    expect(truncated?.kind).not.toBe('Internal');
  });

  it('refuses an encrypted PDF as needing a password', async () => {
    expect((await refusalOf(pdfToMarkdown, inputOf([document_(await encryptedPdf())]), {}))?.kind).toBe(
      'PasswordRequired',
    );
  });

  it('refuses a scan with no text layer, saying so, instead of returning an empty file', async () => {
    const error = await refusalOf(pdfToMarkdown, inputOf([document_(await imageOnlyPdf(2))]), {});
    expect(error?.kind).toBe('UnsupportedFormat');
    expect(error?.kind === 'UnsupportedFormat' ? error.detail.feature : undefined).toBe('no-text-layer');
  });

  it('refuses anything but exactly one PDF', async () => {
    const pdf = await article();
    expect((await refusalOf(pdfToMarkdown, inputOf([]), {}))?.kind).toBe('InvalidInput');
    expect((await refusalOf(pdfToMarkdown, inputOf([document_(pdf), document_(pdf)]), {}))?.kind).toBe(
      'InvalidInput',
    );
    expect(
      (await refusalOf(pdfToMarkdown, inputOf([document_(onePixelJpg(), 'a.jpg', 'jpg')]), {}))?.kind,
    ).toBe('UnsupportedFormat');
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const open: TextDocumentOpener = () => {
      controller.abort();
      return Promise.reject(new Error('opening was interrupted'));
    };
    const { ctx } = recordingContext(controller.signal);
    const outcome: unknown = await runPdfToMarkdown(inputOf([document_(await article())]), ctx, open).then(
      () => 'finished',
      (error: unknown) => error,
    );
    expect(outcome).not.toBe('finished');
  });
});

describeToolInvariants({
  directory: 'pdf-to-markdown',
  shared: ['text', 'raster'],
  run: async () => run(await article()),
  refuse: async () => run(notAPdf()),
});
