/**
 * Lines and paragraphs — FR-123 to FR-125.
 */

import { describe, expect, it } from 'vitest';

import { recordingContext } from '../testing/harness.js';
import { extractText, type PageText } from './extract.js';
import { BODY, article, twoColumns } from './fixtures.js';
import { linesOf, paragraphsOf } from './lines.js';

async function firstPage(bytes: Uint8Array): Promise<PageText> {
  const { ctx } = recordingContext();
  const text = await extractText({ bytes, pages: [0], styles: 'size' }, ctx);
  const page = text.pages[0];
  if (page === undefined) expect.unreachable('the fixture has a page');
  return page;
}

describe('lines', () => {
  it('puts each drawn line on a line of its own', async () => {
    const lines = linesOf(await firstPage(await article())).map((line) => line.text);
    expect(lines.slice(0, 4)).toEqual(['Quarterly report', 'Summary', ...BODY.first]);
    expect(lines).toContain('\u2022 Currency exposure');
    expect(lines).toContain('total = sum(costs)');
  });

  it('reads two columns a column at a time, not across', async () => {
    const lines = linesOf(await firstPage(await twoColumns())).map((line) => line.text);
    expect(lines).toEqual(['left one', 'left two', 'left three', 'right one', 'right two', 'right three']);
  });

  it('is not stretched by the end-of-line marker pdf.js places where the next line starts', async () => {
    // The italic line is followed by a 16-point heading; its marker sits at the heading.
    const lines = linesOf(await firstPage(await article()));
    const noted = lines.find((line) => line.text === 'Noted in passing.');
    expect(noted?.fontSizePt).toBeCloseTo(11, 5);
    expect(noted?.runs.every((run) => run.text.length > 0)).toBe(true);
    expect(lines.find((line) => line.text === 'Risks')).toBeDefined();
  });

  it('records the largest size on each line', async () => {
    const lines = linesOf(await firstPage(await article()));
    expect(lines[0]?.fontSizePt).toBeCloseTo(24, 5);
    expect(lines[2]?.fontSizePt).toBeCloseTo(11, 5);
  });
});

describe('paragraphs', () => {
  it('keeps a paragraph’s lines together and splits at a gap or a change of size', async () => {
    const page = await firstPage(await article());
    const paragraphs = paragraphsOf(linesOf(page), page).map((lines) => lines.map((line) => line.text));
    expect(paragraphs[0]).toEqual(['Quarterly report']);
    expect(paragraphs[1]).toEqual(['Summary']);
    expect(paragraphs[2]).toEqual([...BODY.first]);
    expect(paragraphs[3]).toEqual([...BODY.second]);
  });

  it('starts a new paragraph at the top of a new column', async () => {
    const page = await firstPage(await twoColumns());
    const paragraphs = paragraphsOf(linesOf(page), page);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[1]?.[0]?.text).toBe('right one');
  });
});
