/**
 * Inferring a document's structure, and writing it as Markdown — FR-124.
 *
 * A PDF does not say which line is a heading or which lines are a list. Most producers drop that
 * on the way out; what survives is how each line looks and where it sits. So the structure is
 * inferred from the evidence a reader uses, and only from that:
 *
 *   - **Headings are larger, or bold and alone.** The body size is the size most of the text is
 *     set in, counted by characters, so a document of footnotes and one title still finds its
 *     body. A short paragraph set noticeably larger is a heading, and the distinct larger sizes,
 *     largest first, are levels one, two and three. A short line in bold at body size, standing
 *     alone and not ending like a sentence, is a heading one level below the smallest larger
 *     size. Nothing else is: a long paragraph in large type is a pull quote, not a heading.
 *   - **List items start with a bullet or a number.** The bullets people and word processors use,
 *     and `1.` or `1)`. A line that does not start with one continues the item above it, which is
 *     how a wrapped item looks on the page.
 *   - **Code is set in a fixed-pitch face**, and keeps its lines and its indentation, measured in
 *     character widths from the block's left edge.
 *   - **Everything else is a paragraph**, its lines joined, a word broken across a line by a
 *     hyphen mended.
 *
 * ## Escaping
 *
 * The output is Markdown, so text that happens to look like Markdown has to be escaped or it
 * stops being text: a line starting `# ` in the document is not a heading, and `*` around a word
 * in a contract is not emphasis. Characters with inline meaning are escaped everywhere, and the
 * ones that only mean something at the start of a block are escaped there. Code blocks are
 * verbatim, fenced with a run of backticks longer than any the block contains.
 *
 * > FR-124
 */

import type { DocumentText, TextRun } from '../text/extract.js';
import { linesOf, paragraphsOf, type TextLine } from '../text/lines.js';

/** Proportions and counts that decide what counts as a heading. Typographic, not settings. */
const LARGER = 1.15; // config-exempt: 15% above the body size is a change of role (see lines.ts)
const SIZE_STEP = 0.5; // config-exempt: sizes are compared in half points, the finest a producer varies by
const HEADING_LINES = 3; // config-exempt: a heading that wraps past three lines is a paragraph
const HEADING_CHARACTERS = 200; // config-exempt: likewise, by length
const MAX_LEVEL = 6; // config-exempt: Markdown has six heading levels, CommonMark 4.2
const SIZE_LEVELS = 3; // config-exempt: distinct larger sizes mapped to #, ##, ###
const MONOSPACE_ADVANCE = 0.6; // config-exempt: Courier's advance is 600/1000 em

/** A bullet, then space. The characters a word processor or a person puts before an item. */
const BULLET = /^[\u2022\u25E6\u25AA\u25AB\u2023\u2043\u25CF\u25CB\u25A0\u25A1\u2013\u2014\-*+]\s+/;
/** A number of up to three digits, a full stop or closing bracket, then space. */
const NUMBERED = /^(\d{1,3})[.)]\s+/;

type Block =
  | { readonly kind: 'heading'; readonly level: number; readonly text: string }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: 'code'; readonly lines: readonly string[] };

function roundedSize(size: number): number {
  return Math.round(size / SIZE_STEP) * SIZE_STEP;
}

function charactersIn(lines: readonly TextLine[]): number {
  return lines.reduce((sum, line) => sum + line.text.length, 0);
}

/** The size most characters are set in. */
function bodySizeOf(paragraphs: readonly (readonly TextLine[])[]): number {
  const counts = new Map<number, number>();
  for (const paragraph of paragraphs) {
    for (const line of paragraph) {
      for (const run of line.runs) {
        const size = roundedSize(run.fontSizePt);
        counts.set(size, (counts.get(size) ?? 0) + run.text.trim().length);
      }
    }
  }
  let best = 0;
  let bestCount = -1;
  for (const [size, count] of counts) {
    if (count > bestCount || (count === bestCount && size < best)) {
      best = size;
      bestCount = count;
    }
  }
  return best;
}

function visibleRuns(lines: readonly TextLine[]): TextRun[] {
  return lines.flatMap((line) => line.runs.filter((run) => run.text.trim().length > 0));
}

function isShort(lines: readonly TextLine[]): boolean {
  return lines.length <= HEADING_LINES && charactersIn(lines) <= HEADING_CHARACTERS;
}

function listKindOf(text: string): 'bullet' | 'ordered' | undefined {
  if (BULLET.test(text)) return 'bullet';
  if (NUMBERED.test(text)) return 'ordered';
  return undefined;
}

/** Characters that mean something anywhere in a line of Markdown. */
function escapeInline(text: string): string {
  return text.replace(/[\\`*_[\]<>|]/g, (character) => `\\${character}`);
}

/** Escape a block's text, including what only means something at the start of a block. */
function escapeBlock(text: string): string {
  const inline = escapeInline(text);
  return inline
    .replace(/^(\s*)([#>+=-])/, '$1\\$2')
    .replace(/^(\s*\d{1,9})([.)])/, '$1\\$2');
}

/** A paragraph's lines as one line of text, with a word hyphenated across a line break mended. */
function joinLines(lines: readonly string[]): string {
  let text = '';
  for (const line of lines) {
    if (text.length === 0) text = line;
    else if (/[a-z\u00DF-\u00FF]-$/.test(text) && /^[a-z\u00DF-\u00FF]/.test(line)) text = text.slice(0, -1) + line;
    else text = `${text} ${line}`;
  }
  return text;
}

/** Wrap text in emphasis when every run of it was set that way. */
function emphasised(runs: readonly TextRun[], text: string): string {
  if (runs.length === 0) return text;
  const bold = runs.every((run) => run.weight === 'bold');
  const italic = runs.every((run) => run.slant === 'italic');
  if (bold && italic) return `***${text}***`;
  if (bold) return `**${text}**`;
  if (italic) return `*${text}*`;
  return text;
}

function codeLinesOf(lines: readonly TextLine[], widthPt: number): string[] {
  const left = Math.min(...lines.map((line) => line.box.leftFraction));
  return lines.map((line) => {
    const advance = MONOSPACE_ADVANCE * line.fontSizePt;
    const indent = advance > 0 ? Math.round(((line.box.leftFraction - left) * widthPt) / advance) : 0;
    return `${' '.repeat(Math.max(0, indent))}${line.text}`;
  });
}

/** Split a paragraph's lines into list items and the text around them. */
function listOrParagraphs(lines: readonly TextLine[]): Block[] {
  const blocks: Block[] = [];
  let prose: TextLine[] = [];
  let list: { ordered: boolean; items: string[][] } | undefined;

  const flushProse = (): void => {
    if (prose.length > 0) {
      const text = escapeBlock(joinLines(prose.map((line) => line.text)));
      blocks.push({ kind: 'paragraph', text: emphasised(visibleRuns(prose), text) });
    }
    prose = [];
  };
  const flushList = (): void => {
    if (list !== undefined) {
      const items = list.items.map((item) => escapeInline(joinLines(item)));
      blocks.push({ kind: 'list', ordered: list.ordered, items });
    }
    list = undefined;
  };

  for (const line of lines) {
    const kind = listKindOf(line.text);
    if (kind !== undefined) {
      flushProse();
      const ordered = kind === 'ordered';
      if (list === undefined || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      const number = NUMBERED.exec(line.text)?.[1];
      const body = line.text.replace(ordered ? NUMBERED : BULLET, '');
      list.items.push([ordered ? `${number ?? '1'}. ${body}` : body]);
    } else if (list !== undefined) {
      list.items[list.items.length - 1]?.push(line.text);
    } else {
      prose.push(line);
    }
  }
  flushProse();
  flushList();
  return blocks;
}

function render(block: Block): string {
  switch (block.kind) {
    case 'heading':
      return `${'#'.repeat(block.level)} ${block.text}`;
    case 'paragraph':
      return block.text;
    case 'list':
      // An ordered item carries its own number, kept from the document. `escapeInline` leaves
      // full stops alone, so the number survives as a list marker.
      return block.items.map((item) => (block.ordered ? item : `- ${item}`)).join('\n');
    case 'code': {
      const longest = Math.max(0, ...block.lines.map((line) => Math.max(0, ...[...line.matchAll(/`+/g)].map((match) => match[0].length))));
      const fence = '`'.repeat(Math.max(3, longest + 1));
      return `${fence}\n${block.lines.join('\n')}\n${fence}`;
    }
  }
}

/** The document as Markdown, ending with a newline; empty if there is no text at all. */
export function markdownOf(text: DocumentText): string {
  const pages = text.pages.map((page) => ({ page, paragraphs: paragraphsOf(linesOf(page), page) }));
  const allParagraphs = pages.flatMap((entry) => entry.paragraphs);
  const body = bodySizeOf(allParagraphs);

  const headingSizes = [
    ...new Set(
      allParagraphs
        .filter((lines) => isShort(lines) && roundedSize(Math.max(...lines.map((line) => line.fontSizePt))) > body * LARGER)
        .map((lines) => roundedSize(Math.max(...lines.map((line) => line.fontSizePt)))),
    ),
  ].sort((a, b) => b - a);
  const levelOfSize = (size: number): number => Math.min(headingSizes.indexOf(size) + 1, SIZE_LEVELS + 1);
  const boldLevel = Math.min(Math.min(headingSizes.length, SIZE_LEVELS) + 1, MAX_LEVEL);

  const blocks: Block[] = [];
  for (const { page, paragraphs } of pages) {
    for (const lines of paragraphs) {
      const runs = visibleRuns(lines);
      const size = roundedSize(Math.max(...lines.map((line) => line.fontSizePt)));
      const joined = joinLines(lines.map((line) => line.text));

      if (runs.length > 0 && runs.every((run) => run.monospace)) {
        blocks.push({ kind: 'code', lines: codeLinesOf(lines, page.widthPt) });
      } else if (isShort(lines) && headingSizes.includes(size)) {
        blocks.push({ kind: 'heading', level: levelOfSize(size), text: escapeInline(joined) });
      } else if (
        lines.length === 1 &&
        isShort(lines) &&
        runs.length > 0 &&
        runs.every((run) => run.weight === 'bold') &&
        listKindOf(joined) === undefined &&
        !/[.,;:!?]$/.test(joined)
      ) {
        blocks.push({ kind: 'heading', level: boldLevel, text: escapeInline(joined) });
      } else {
        blocks.push(...listOrParagraphs(lines));
      }
    }
  }

  return blocks.length === 0 ? '' : `${blocks.map(render).join('\n\n')}\n`;
}
