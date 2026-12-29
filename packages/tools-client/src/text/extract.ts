/**
 * Reading a document's text layer, with where each piece sits and how it is set — FR-123 to
 * FR-125, and the piece FR-122 and the AI tier (FR-301) are written against.
 *
 * Every tool that reads text needs the same three things, and each consumer weights them
 * differently:
 *
 *   - **The text**, in the order the document draws it. PDF to text (FR-123) wants nothing
 *     else, and the AI tier sends nothing else (FR-301: extracted text, never the file).
 *   - **Where it is.** Markdown (FR-124) needs vertical gaps to find paragraphs, Compare (FR-125)
 *     needs page and line breaks to align two documents, and a redaction that searched for a
 *     phrase would need the box over each occurrence to draw a region.
 *   - **How it is set.** Size and weight are how a heading is told from a paragraph — the
 *     document never says "this is a heading" in a way that survives most producers.
 *
 * So the result is a run per piece of text pdf.js reports, carrying all three, and the
 * interpretation — lines, paragraphs, headings — is left to `lines.ts` and to each tool.
 *
 * ## The coordinate frame is Redact's
 *
 * A run's `box` is a `FractionalBox` of the page *as shown*: the crop box, with the page's
 * `/Rotate` applied, measured from the bottom left. That is the frame `RedactionRegion.box`
 * and the interface's region drawer already use (`raster/covers.ts`), so a box found here is a
 * region Redact can be handed without conversion, and a highlight drawn over a thumbnail lands
 * on the text it means. Fractions rather than points because every consumer that draws needs
 * fractions and the two that measure gaps have `PageText.heightPt` to scale by.
 *
 * ## Font weight costs a second pass, so it is asked for
 *
 * pdf.js's text content reports a font's size and generic family and nothing else. Whether it
 * is bold or italic is known only once the page's fonts are loaded, which happens when its
 * operator list is built — a second walk over the content stream. Markdown pays for it; text
 * extraction and comparison do not need it and do not. `styles` makes the cost a decision at
 * the call site, and a run that was not asked reports `'unknown'` rather than a guessed
 * `'regular'`, which would be a false statement about the document.
 *
 * ## What it refuses, and what it reports instead
 *
 * Opening failures are classified by the same `classifyRenderFailure` the rasteriser uses —
 * encrypted, damaged and out-of-memory each with their own kind. A document that opens but has
 * no text is *not* an error here: an empty page among fifty is ordinary, and only the tool
 * knows whether nothing at all is a failure. `checkTextLayer` is how a tool says it is.
 *
 * No URL of any kind is configured — no character maps, no standard font data — so the engine
 * reaches nothing but the bytes it was handed (INV-6, FR-100). Logging is off for the same
 * reason the workers silence it: pdf.js warns about fonts and structures read out of the user's
 * file.
 *
 * > FR-123, FR-124, FR-125, FR-122, FR-301, FR-100, INV-1, INV-6, HW-02, REL-03, UI-04
 */

import {
  createError,
  ToolErrorException,
  type FractionalBox,
  type ToolContext,
  type ToolError,
} from '@misterpdf/core';

import { classifyRenderFailure } from '../raster/errors.js';

/** The direction a run is written in, as the document declares it. */
export type TextDirection = 'ltr' | 'rtl' | 'ttb';

/** Whether a run's font is bold — `'unknown'` where the caller did not ask (see the heading). */
export type FontWeight = 'bold' | 'regular' | 'unknown';

/** Whether a run's font is italic — `'unknown'` where the caller did not ask. */
export type FontSlant = 'italic' | 'upright' | 'unknown';

/** One piece of text as the document draws it. */
export interface TextRun {
  /** The characters, exactly as extracted. May be whitespace; never interpreted. */
  readonly text: string;
  /** Where it sits: fractions of the page as shown, from the bottom left (see the heading). */
  readonly box: FractionalBox;
  /** The size it is set at, in points: the length of the text matrix's vertical axis. */
  readonly fontSizePt: number;
  readonly weight: FontWeight;
  readonly slant: FontSlant;
  /** Set in a fixed-pitch face — code, tables typed in a terminal, a typewriter scan's OCR. */
  readonly monospace: boolean;
  readonly direction: TextDirection;
  /** The document ends a line after this run. A hint from the producer, not a guarantee. */
  readonly endsLine: boolean;
}

/** One page's text. */
export interface PageText {
  /** Zero-based, in the document. */
  readonly pageIndex: number;
  /** The page as shown, in points: crop box, rotation applied. What `box` fractions are of. */
  readonly widthPt: number;
  readonly heightPt: number;
  /** In the order the document draws them, which is the closest thing a PDF has to reading order. */
  readonly runs: readonly TextRun[];
}

/** A document's text. */
export interface DocumentText {
  /** Pages in the document, whether or not each was read. */
  readonly pageCount: number;
  /** The pages read, in the order they were asked for. */
  readonly pages: readonly PageText[];
}

/** What to read. Plain data, so a read can be requested across a worker boundary. */
export interface TextRequest {
  readonly bytes: Uint8Array;
  /** Zero-based page indices, or every page. */
  readonly pages: 'all' | readonly number[];
  /** Whether to load fonts to learn weight and slant. See the heading for what it costs. */
  readonly styles: 'size' | 'size-and-weight';
}

// --- The engine seam ------------------------------------------------------------------------

/** pdf.js's text item, narrowed to what is read. Structural so a test can supply one. */
interface SourceItem {
  readonly str: string;
  readonly dir: string;
  readonly width: number;
  readonly height: number;
  readonly transform: readonly number[];
  readonly fontName: string;
  readonly hasEOL: boolean;
}

/** pdf.js's per-font text style. */
interface SourceStyle {
  readonly fontFamily: string;
  readonly ascent: number;
  readonly descent: number;
}

/** A font's flags, once loaded. */
export interface SourceFontFlags {
  readonly bold: boolean;
  readonly italic: boolean;
}

/** One page, as much of pdf.js's page as this reads. */
export interface TextSourcePage {
  /** The page as shown: width and height in points, and the matrix from user space to it. */
  readonly view: {
    readonly width: number;
    readonly height: number;
    readonly transform: readonly number[];
  };
  readonly content: () => Promise<{
    readonly items: readonly unknown[];
    readonly styles: Readonly<Record<string, SourceStyle>>;
  }>;
  /** Load the page's fonts and report each one's flags. Only called for `size-and-weight`. */
  readonly fontFlags: (fontNames: readonly string[]) => Promise<ReadonlyMap<string, SourceFontFlags>>;
  readonly cleanup: () => void;
}

/** A document, as much of pdf.js's as this reads. */
export interface TextSourceDocument {
  readonly numPages: number;
  readonly getPage: (oneBased: number) => Promise<TextSourcePage>;
  readonly destroy: () => Promise<void>;
}

/** How a document is opened. The seam a test replaces; defaulted, so a tool passes none. */
export type TextDocumentOpener = (bytes: Uint8Array) => Promise<TextSourceDocument>;

/** pdf.js's "errors only" verbosity: nothing read out of the file is logged (INV-6). */
const ERRORS_ONLY = 0; // config-exempt: pdf.js VerbosityLevel.ERRORS, a library constant

function isSourceItem(value: unknown): value is SourceItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'str' in value &&
    'transform' in value &&
    typeof (value as { str: unknown }).str === 'string'
  );
}

function flagsOf(value: unknown): SourceFontFlags | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const font = value as { bold?: unknown; black?: unknown; italic?: unknown };
  return { bold: font.bold === true || font.black === true, italic: font.italic === true };
}

/** Open a document with pdf.js. The real opener. */
export const openTextWithPdfJs: TextDocumentOpener = async (bytes) => {
  const pdfjs = await import('pdfjs-dist');
  const task = pdfjs.getDocument({
    // Copied: pdf.js takes ownership of the buffer it is given, and the caller still owns its input.
    data: new Uint8Array(bytes),
    // The rasteriser's two reasons apply unchanged — a worker has no `document` for pdf.js's
    // font loader — and text extraction never draws a glyph, so nothing is lost.
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: ERRORS_ONLY,
  });
  const opened = await task.promise;
  return {
    numPages: opened.numPages,
    getPage: async (oneBased) => {
      const page = await opened.getPage(oneBased);
      const viewport = page.getViewport({ scale: 1 });
      return {
        view: { width: viewport.width, height: viewport.height, transform: viewport.transform },
        content: async () => {
          const content = await page.getTextContent();
          return { items: content.items, styles: content.styles };
        },
        fontFlags: async (fontNames) => {
          // Building the operator list is what loads the fonts into `commonObjs`.
          await page.getOperatorList();
          const flags = new Map<string, SourceFontFlags>();
          for (const name of fontNames) {
            if (!page.commonObjs.has(name)) continue;
            const found = flagsOf(page.commonObjs.get(name));
            if (found !== undefined) flags.set(name, found);
          }
          return flags;
        },
        cleanup: () => {
          page.cleanup();
        },
      };
    },
    destroy: () => task.destroy(),
  };
};

// --- Geometry --------------------------------------------------------------------------------

type Matrix = readonly [number, number, number, number, number, number];

function matrixOf(values: readonly number[]): Matrix {
  return [
    values[0] ?? 1,
    values[1] ?? 0,
    values[2] ?? 0,
    values[3] ?? 1,
    values[4] ?? 0,
    values[5] ?? 0,
  ];
}

function apply(m: Matrix, x: number, y: number): readonly [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Fallbacks for a font pdf.js reported no metrics for: typical Latin ascent and descent. */
const DEFAULT_ASCENT = 0.8; // config-exempt: typographic proportion, not a setting
const DEFAULT_DESCENT = -0.2; // config-exempt: typographic proportion, not a setting

/**
 * The box a run covers on the page as shown.
 *
 * The run's baseline starts at the text matrix's origin and runs `width` points along its
 * horizontal axis; it rises `ascent` and falls `descent` font sizes along its vertical one. The
 * four corners go through the viewport's matrix — which carries the crop box offset and the
 * rotation, and flips to a top-left origin — and the bounding box of the result is flipped back.
 */
function boxOf(
  item: SourceItem,
  style: SourceStyle | undefined,
  view: TextSourcePage['view'],
): { readonly box: FractionalBox; readonly fontSizePt: number } {
  const [a, b, c, d, e, f] = matrixOf(item.transform);
  const along = Math.hypot(a, b);
  const up = Math.hypot(c, d);
  const fontSizePt = up > 0 ? up : along;
  const ux = along > 0 ? a / along : 1;
  const uy = along > 0 ? b / along : 0;
  const vx = up > 0 ? c / up : 0;
  const vy = up > 0 ? d / up : 1;
  const ascent = (style?.ascent ?? DEFAULT_ASCENT) * fontSizePt;
  const descent = (style?.descent ?? DEFAULT_DESCENT) * fontSizePt;
  const width = Math.max(0, item.width);

  const corners = [
    [e + vx * descent, f + vy * descent],
    [e + ux * width + vx * descent, f + uy * width + vy * descent],
    [e + vx * ascent, f + vy * ascent],
    [e + ux * width + vx * ascent, f + uy * width + vy * ascent],
  ] as const;
  const toView = matrixOf(view.transform);
  const shown = corners.map(([x, y]) => apply(toView, x, y));
  const xs = shown.map((point) => point[0]);
  const ys = shown.map((point) => point[1]);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const pageWidth = view.width > 0 ? view.width : 1;
  const pageHeight = view.height > 0 ? view.height : 1;

  return {
    fontSizePt,
    box: {
      leftFraction: left / pageWidth,
      bottomFraction: 1 - bottom / pageHeight,
      widthFraction: (right - left) / pageWidth,
      heightFraction: (bottom - top) / pageHeight,
    },
  };
}

function directionOf(dir: string): TextDirection {
  return dir === 'rtl' ? 'rtl' : dir === 'ttb' ? 'ttb' : 'ltr';
}

// --- The read --------------------------------------------------------------------------------

function pageOutOfRange(): ToolError {
  return createError('InvalidInput', { expectation: 'page-selection' });
}

function classify(thrown: unknown): ToolError {
  return thrown instanceof ToolErrorException ? thrown.error : classifyRenderFailure(thrown);
}

async function readPage(
  source: TextSourcePage,
  pageIndex: number,
  styles: TextRequest['styles'],
): Promise<PageText> {
  const content = await source.content();
  const items = content.items.filter(isSourceItem);
  const fontNames = [...new Set(items.map((item) => item.fontName))];
  const flags =
    styles === 'size-and-weight' && fontNames.length > 0
      ? await source.fontFlags(fontNames)
      : undefined;

  const runs: TextRun[] = items.map((item) => {
    const style = content.styles[item.fontName];
    const { box, fontSizePt } = boxOf(item, style, source.view);
    const flag = flags?.get(item.fontName);
    return {
      text: item.str,
      box,
      fontSizePt,
      weight: flags === undefined ? 'unknown' : flag?.bold === true ? 'bold' : 'regular',
      slant: flags === undefined ? 'unknown' : flag?.italic === true ? 'italic' : 'upright',
      monospace: style?.fontFamily === 'monospace',
      direction: directionOf(item.dir),
      endsLine: item.hasEOL,
    };
  });

  return { pageIndex, widthPt: source.view.width, heightPt: source.view.height, runs };
}

/**
 * Read the text of the selected pages.
 *
 * Reports determinate progress per page at `process`, checks for cancellation between pages,
 * and holds one pdf.js page at a time: a page's internal structures are released as soon as
 * its runs are copied out, so the retained cost is the text and its geometry, which for a
 * 500-page document is a few megabytes rather than the document graph (HW-02).
 */
export async function extractText(
  request: TextRequest,
  ctx: ToolContext,
  open: TextDocumentOpener = openTextWithPdfJs,
): Promise<DocumentText> {
  ctx.onProgress({ determinacy: 'indeterminate', stage: 'load' });

  let document: TextSourceDocument;
  try {
    document = await open(request.bytes);
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    throw new ToolErrorException(classify(thrown));
  }

  try {
    const selected =
      request.pages === 'all'
        ? Array.from({ length: document.numPages }, (_unused, index) => index)
        : request.pages;
    if (selected.length === 0) throw new ToolErrorException(pageOutOfRange());
    for (const index of selected) {
      if (!Number.isInteger(index) || index < 0 || index >= document.numPages) {
        throw new ToolErrorException(pageOutOfRange());
      }
    }

    const pages: PageText[] = [];
    for (const [position, index] of selected.entries()) {
      ctx.signal.throwIfAborted();
      let page: TextSourcePage | undefined;
      try {
        page = await document.getPage(index + 1);
        pages.push(await readPage(page, index, request.styles));
      } catch (thrown: unknown) {
        ctx.signal.throwIfAborted();
        throw new ToolErrorException(classify(thrown));
      } finally {
        page?.cleanup();
      }
      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: position + 1,
        total: selected.length,
      });
    }

    return { pageCount: document.numPages, pages };
  } finally {
    await document.destroy().catch(() => undefined);
  }
}

/**
 * Whether any page read carries a character that is not whitespace.
 *
 * An OCR layer drawn invisibly over a scan counts: it is a text layer, and extracting it is
 * exactly what a user with a searchable scan wants.
 */
export function hasTextLayer(text: DocumentText): boolean {
  return text.pages.some((page) => page.runs.some((run) => run.text.trim().length > 0));
}

/**
 * Refuse a document with no text at all — a scan, a photograph, a page of vector drawing.
 *
 * `UnsupportedFormat` with the `no-text-layer` feature: the file is a PDF and was accepted as
 * one, so the message names what is missing inside it rather than its format. An empty result
 * would look exactly like a tool that lost the text.
 */
export function checkTextLayer(text: DocumentText): ToolError | undefined {
  return hasTextLayer(text)
    ? undefined
    : createError('UnsupportedFormat', {
        detected: 'pdf',
        accepted: ['pdf'],
        feature: 'no-text-layer',
      });
}
