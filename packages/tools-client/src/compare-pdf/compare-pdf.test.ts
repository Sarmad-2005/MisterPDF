/**
 * Compare PDF — FR-125.
 *
 * The documents are read by the real pdf.js; the differences are asserted on the report the
 * user receives, and on the comparison model beneath it where counting is clearer.
 */

import { describe, expect, it } from 'vitest';

import type { ToolOutput } from '@misterpdf/core';

import { encryptedPdf, notAPdf, onePixelJpg, truncatedPdf } from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import type { TextDocumentOpener } from '../text/extract.js';
import { imageOnlyPdf, pagesOfLines } from '../text/fixtures.js';
import { comparePdf, runComparePdf, type ComparePdfOptions } from './compare-pdf.js';
import { diffSequences } from './diff.js';

const OPTIONS: ComparePdfOptions = Object.freeze({
  labels: Object.freeze({
    title: 'comparison',
    identical: 'no differences',
    summary: 'removed {removed}, added {added}',
    page: 'p{page}',
  }),
});

const CONTRACT = Object.freeze([
  ['the supplier delivers within thirty days', 'payment is due on delivery', 'either party may end this'],
  ['signed in two copies'],
]);

async function run(before: Uint8Array, after: Uint8Array): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return comparePdf.run(
    inputOf([document_(before, 'v1.pdf'), document_(after, 'v2.pdf')]),
    OPTIONS,
    ctx,
  );
}

async function reportOf(before: Uint8Array, after: Uint8Array): Promise<string> {
  return new TextDecoder().decode((await run(before, after)).documents[0]?.bytes);
}

function count(html: string, tag: 'del' | 'ins'): number {
  return [...html.matchAll(new RegExp(`<${tag}>`, 'g'))].length;
}

describe('two identical documents', () => {
  it('reports no differences, and marks nothing', async () => {
    const bytes = await pagesOfLines(CONTRACT);
    const html = await reportOf(bytes, bytes);
    expect(html).toContain('<p class="summary">no differences</p>');
    expect(count(html, 'del')).toBe(0);
    expect(count(html, 'ins')).toBe(0);
    expect(html).not.toContain('class="changed"');
    // Every line still shown, on both sides.
    expect([...html.matchAll(/the supplier delivers within thirty days/g)]).toHaveLength(2);
  });
});

describe('two completely different documents', () => {
  it('reports everything on the left removed and everything on the right added', async () => {
    const before = await pagesOfLines([['alpha beta gamma', 'delta epsilon']]);
    const after = await pagesOfLines([['one two three four', 'five six', 'seven']]);
    const html = await reportOf(before, after);
    expect(html).toContain('removed 5, added 7');
    expect(html).not.toMatch(/<td>[^<]*(alpha|one)[^<]*<\/td>/);
    expect(count(html, 'del')).toBe(2);
    expect(count(html, 'ins')).toBe(3);
  });
});

describe('a real edit', () => {
  it('marks a changed word, not the whole line', async () => {
    const after = CONTRACT.map((page) => [...page]);
    after[0] = ['the supplier delivers within sixty days', ...(CONTRACT[0]?.slice(1) ?? [])];
    const html = await reportOf(await pagesOfLines(CONTRACT), await pagesOfLines(after));
    expect(html).toContain('removed 1, added 1');
    expect(html).toContain('the supplier delivers within <del>thirty</del> days');
    expect(html).toContain('the supplier delivers within <ins>sixty</ins> days');
  });

  it('shows an added line on the right only, and a removed one on the left only', async () => {
    const after = [['the supplier delivers within thirty days', 'a new clause here', 'payment is due on delivery'], ['signed in two copies']];
    const removedLast = [CONTRACT[0] ?? []];
    const added = await reportOf(await pagesOfLines(CONTRACT), await pagesOfLines(after));
    expect(added).toContain('<td class="page"></td><td></td><td class="page">p1</td><td><ins>a new clause here</ins></td>');
    const removed = await reportOf(await pagesOfLines(CONTRACT), await pagesOfLines(removedLast));
    expect(removed).toContain('<td class="page">p2</td><td><del>signed in two copies</del></td><td class="page"></td><td></td>');
  });

  it('is not fooled by text moving to another page', async () => {
    const reflowed = await pagesOfLines([[...(CONTRACT[0] ?? []), ...(CONTRACT[1] ?? [])]]);
    const html = await reportOf(await pagesOfLines(CONTRACT), reflowed);
    expect(html).toContain('no differences');
  });
});

describe('the report', () => {
  it('is one HTML file, named for both documents', async () => {
    const output = await run(await pagesOfLines(CONTRACT), await pagesOfLines(CONTRACT));
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.format).toBe('html');
    expect(output.documents[0]?.suggestedName).toBe('v1-vs-v2.html');
  });

  it('escapes the document’s text, and permits nothing but its own style', async () => {
    const hostile = await pagesOfLines([['<script>alert(1)</script> & "quoted"']]);
    const html = await reportOf(hostile, await pagesOfLines([['plain']]));
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot;');
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
    expect(html).not.toMatch(/<(script|img|link|iframe)\b/);
  });

  it('uses the caller’s words, and the documents’ names as the column headings', async () => {
    const html = await reportOf(await pagesOfLines(CONTRACT), await pagesOfLines(CONTRACT));
    expect(html).toContain('<title>comparison</title>');
    expect(html).toContain('<th colspan="2">v1.pdf</th><th colspan="2">v2.pdf</th>');
    expect(html).toContain('<td class="page">p2</td>');
  });

  it('reports one bar across both documents, then the assembly', async () => {
    const { ctx, progress } = recordingContext();
    const bytes = await pagesOfLines([['a'], ['b']]);
    await comparePdf.run(inputOf([document_(bytes), document_(bytes)]), OPTIONS, ctx);
    const determinate = progress.flatMap((report) =>
      report.determinacy === 'determinate' ? [`${report.completed}/${report.total}`] : [],
    );
    expect(determinate).toEqual(['1/4', '2/4', '3/4', '4/4']);
    expect(progress.at(-1)).toEqual({ determinacy: 'indeterminate', stage: 'assemble' });
  });
});

describe('what it refuses', () => {
  const good = (): Promise<Uint8Array> => pagesOfLines(CONTRACT);

  it('refuses a malformed PDF in either position', async () => {
    for (const pair of [[notAPdf(), null], [null, notAPdf()]] as const) {
      const before = pair[0] ?? (await good());
      const after = pair[1] ?? (await good());
      const error = await refusalOf(comparePdf, inputOf([document_(before), document_(after)]), OPTIONS);
      expect(error?.kind).toBe('CorruptDocument');
    }
    const truncated = await refusalOf(
      comparePdf,
      inputOf([document_(await good()), document_(await truncatedPdf(0.3))]),
      OPTIONS,
    );
    expect(truncated?.kind).toBeDefined();
    expect(truncated?.kind).not.toBe('Internal');
  });

  it('refuses an encrypted PDF as needing a password', async () => {
    const error = await refusalOf(comparePdf, inputOf([document_(await encryptedPdf()), document_(await good())]), OPTIONS);
    expect(error?.kind).toBe('PasswordRequired');
  });

  it('refuses a scan with no text layer in either position, saying so', async () => {
    for (const scanFirst of [true, false]) {
      const scan = document_(await imageOnlyPdf());
      const text = document_(await good());
      const error = await refusalOf(comparePdf, inputOf(scanFirst ? [scan, text] : [text, scan]), OPTIONS);
      expect(error?.kind).toBe('UnsupportedFormat');
      expect(error?.kind === 'UnsupportedFormat' ? error.detail.feature : undefined).toBe('no-text-layer');
    }
  });

  it('refuses anything but exactly two PDFs', async () => {
    const pdf = await good();
    expect((await refusalOf(comparePdf, inputOf([document_(pdf)]), OPTIONS))?.kind).toBe('InvalidInput');
    expect(
      (await refusalOf(comparePdf, inputOf([document_(pdf), document_(pdf), document_(pdf)]), OPTIONS))?.kind,
    ).toBe('InvalidInput');
    expect(
      (await refusalOf(comparePdf, inputOf([document_(pdf), document_(onePixelJpg(), 'a.jpg', 'jpg')]), OPTIONS))?.kind,
    ).toBe('UnsupportedFormat');
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const open: TextDocumentOpener = () => {
      controller.abort();
      return Promise.reject(new Error('opening was interrupted'));
    };
    const { ctx } = recordingContext(controller.signal);
    const pdf = await good();
    const outcome: unknown = await runComparePdf(inputOf([document_(pdf), document_(pdf)]), OPTIONS, ctx, open).then(
      () => 'finished',
      (error: unknown) => error,
    );
    expect(outcome).not.toBe('finished');
  });
});

describe('the line diff', () => {
  function apply(a: readonly string[], b: readonly string[], budget?: number): { kept: string[]; rebuilt: string[] } {
    const ops = diffSequences(a, b, budget);
    const kept = ops.flatMap((op) => (op.kind === 'equal' ? [a[op.a] ?? ''] : []));
    const rebuilt = ops.flatMap((op) => (op.kind === 'delete' ? [] : [b[op.b] ?? '']));
    return { kept, rebuilt };
  }

  it('accounts for every line of both sides exactly once, in order', () => {
    const a = ['a', 'b', 'c', 'a', 'd', 'e', 'b'];
    const b = ['x', 'b', 'c', 'y', 'a', 'e', 'b', 'z'];
    const ops = diffSequences(a, b);
    expect(ops.flatMap((op) => (op.kind === 'insert' ? [] : [op.a]))).toEqual(a.map((_unused, index) => index));
    expect(ops.flatMap((op) => (op.kind === 'delete' ? [] : [op.b]))).toEqual(b.map((_unused, index) => index));
    expect(apply(a, b).rebuilt).toEqual(b);
    // The longest common subsequence of this pair is b, c, a, e, b.
    expect(apply(a, b).kept).toEqual(['b', 'c', 'a', 'e', 'b']);
  });

  it('reports an unanchored gap over the budget as replaced, rather than spending the memory', () => {
    // No line occurs once on either side, so nothing anchors and the gap is solved exactly or not
    // at all, by the budget.
    const a = ['x', 'y', 'x', 'y'];
    const b = ['y', 'x', 'y', 'x'];
    expect(apply(a, b, 1).kept).toEqual([]);
    expect(apply(a, b, 1).rebuilt).toEqual(b);
    expect(apply(a, b).kept).toHaveLength(3);
  });

  it('compares two large unrelated documents quickly, without a quadratic table', () => {
    const a = Array.from({ length: 20_000 }, (_unused, index) => `left line ${index}`);
    const b = Array.from({ length: 20_000 }, (_unused, index) => `right line ${index}`);
    const started = performance.now();
    const ops = diffSequences(a, b);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(ops.filter((op) => op.kind === 'equal')).toHaveLength(0);
    expect(ops).toHaveLength(40_000);
  });

  it('finds a one-line edit in a large document', () => {
    const a = Array.from({ length: 20_000 }, (_unused, index) => `line ${index}`);
    const b = [...a];
    b[12_345] = 'edited';
    const ops = diffSequences(a, b);
    expect(ops.filter((op) => op.kind !== 'equal')).toEqual([
      { kind: 'delete', a: 12_345 },
      { kind: 'insert', b: 12_345 },
    ]);
  });
});

describeToolInvariants({
  directory: 'compare-pdf',
  shared: ['text', 'raster'],
  run: async () => run(await pagesOfLines(CONTRACT), await pagesOfLines([['changed']])),
  refuse: async () => run(notAPdf(), notAPdf()),
});
