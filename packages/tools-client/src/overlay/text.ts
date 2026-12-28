/**
 * Drawing text onto a page where a placement says — FR-108, FR-109, FR-110.
 *
 * Three tools stamp text onto pages and all three do it the same way: embed one font,
 * measure the line, anchor the box, correct for pdf-lib's rotation origin, draw. The
 * measuring and the correction are the parts that are easy to get subtly wrong and invisible
 * when they are, which is why they are here once rather than in three tools.
 *
 * ## The font is Helvetica, and what that costs
 *
 * One of the fourteen standard fonts, which means no font programme is embedded in the
 * output: a page number adds a few hundred bytes rather than a few hundred kilobytes, and a
 * 500-page document is stamped without the file growing noticeably. Every conforming reader
 * has it.
 *
 * The cost is honest and is checked rather than discovered: a standard font is encoded in
 * WinAnsi, which covers Latin and nothing else. **Urdu text cannot be drawn with it.** That
 * is a real limitation of this tool rather than of the product — UI-11 is about the
 * interface's own words and holds — and it is a limitation a user meets by typing, so
 * `checkDrawableText` refuses before anything is drawn rather than letting pdf-lib throw
 * from inside the loop. Supporting other scripts means embedding a subsetted font, which is
 * a bundle-size and licence decision rather than a line of code, and belongs to whoever
 * closes it (SRS OI-01's neighbour, not OI-01 itself).
 *
 * ## Why the height includes the descender
 *
 * The anchored box has to be the box the glyphs actually occupy, or content anchored to the
 * foot of a page sits with its descenders below the edge — a "page 3" whose comma-tail is
 * clipped by the paper. `heightAtSize` with the descender is that box, and the baseline sits
 * that far up from its bottom edge, which is the offset `drawPlacedText` applies.
 */

import { StandardFonts, degrees, rgb, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  anchoredOrigin,
  createError,
  ToolErrorException,
  type ContentSize,
  type OverlayPlacement,
  type PageBox,
  type ToolContext,
  type ToolError,
} from '@misterpdf/core';

import { rotatedOrigin } from './geometry.js';

/** Black. Not configurable: FR-108 to FR-110 do not ask for a colour, so none is invented. */
const INK = rgb(0, 0, 0); // config-exempt: the default ink, not a setting

/**
 * Embed the font every text overlay is drawn in.
 *
 * `embedFont` rather than `embedStandardFont` because it is the asynchronous form and the
 * only one that reports a failure the same way the rest of a run does. A standard font
 * cannot really fail to embed; what this is actually buying is that if it ever does, the
 * user is told something from the taxonomy rather than meeting an unclassified crash.
 */
export async function embedOverlayFont(
  document: PDFDocument,
  ctx: ToolContext,
  // Helvetica for every overlay but one: FR-118's typed signature is set in Times Italic, which is
  // also one of the fourteen standard fonts, so it costs the output nothing either and carries
  // the same WinAnsi limit `checkDrawableText` checks.
  face: StandardFonts = StandardFonts.Helvetica,
): Promise<PDFFont> {
  try {
    return await document.embedFont(face);
  } catch {
    ctx.signal.throwIfAborted();
    throw new ToolErrorException(createError('Internal', {}));
  }
}

/**
 * Refuse text the font cannot draw — UI-10.
 *
 * Checked against the font's own character set rather than by catching an encoding error,
 * for two reasons. It happens before any page is touched, so a document is not half-stamped
 * when it fails; and it is one refusal for the whole run rather than one per page, so a
 * 500-page document does not produce the same message five hundred times.
 *
 * `InvalidInput{text-value}` is the nearest true kind: the text is not something this tool
 * can accept, and the correction is to change it. It is not a `CorruptDocument` — nothing is
 * wrong with the document — and not `Internal`, because it is the user's input and they can
 * act on it.
 */
export function checkDrawableText(font: PDFFont, text: string): ToolError | undefined {
  const drawable = font.getCharacterSet();
  const supported = new Set<number>(drawable);
  for (const character of text) {
    const code = character.codePointAt(0);
    // A newline is not in the character set and is not a character anybody typed on purpose
    // in a one-line footer; it is drawn as a line break by pdf-lib and is allowed through.
    if (character === '\n' || character === '\r') continue;
    if (code === undefined || !supported.has(code)) {
      return createError('InvalidInput', { expectation: 'text-value' });
    }
  }
  return undefined;
}

/**
 * The smallest and largest text any overlay may be set in.
 *
 * Shared by the three tools that draw text, because the bounds are a property of what is
 * legible on paper rather than of any one of them. The floor is where text stops being
 * readable at all; the ceiling is where it stops being an annotation and becomes the page.
 *
 * Bounds rather than a default. A default size here would be a hardcoded limit inside a tool
 * and DC-09 wants limits configurable, so the interface supplies the value from its own
 * controls and this only refuses the ones no page can use (FR-601).
 */
const FONT_SIZE_BOUNDS = Object.freeze({ min: 4, max: 72 }); // config-exempt: legibility on paper, not a setting

/**
 * Refuse a font size no page can use.
 *
 * `InvalidInput{numeric-value}`, which is what the user can act on: the number they typed is
 * out of range and the correction is to type another (UI-10).
 */
export function checkFontSize(fontSizePt: number): ToolError | undefined {
  if (
    !Number.isFinite(fontSizePt) ||
    fontSizePt < FONT_SIZE_BOUNDS.min ||
    fontSizePt > FONT_SIZE_BOUNDS.max
  ) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  return undefined;
}

/** How large a line of text is when drawn, including its descender. */
export function textExtent(font: PDFFont, text: string, fontSizePt: number): ContentSize {
  return {
    widthPt: font.widthOfTextAtSize(text, fontSizePt),
    heightPt: font.heightAtSize(fontSizePt),
  };
}

/** What `drawPlacedText` needs to know. */
export interface PlacedText {
  readonly text: string;
  readonly font: PDFFont;
  readonly fontSizePt: number;
  readonly placement: OverlayPlacement;
  /** The page's own box, which the anchor is measured against. */
  readonly box: PageBox;
}

/**
 * Draw one line of text where the placement says.
 *
 * The whole arrangement in five lines: measure, anchor, lift the baseline off the box's
 * bottom edge, correct for pdf-lib rotating about the point rather than the centre, draw.
 * Returns the box it drew into, so a caller that wants to know where the content went — the
 * tiling loop in FR-109 does — does not have to work it out a second way.
 */
export function drawPlacedText(page: PDFPage, placed: PlacedText): PageBox {
  const { text, font, fontSizePt, placement, box } = placed;

  const extent = textExtent(font, text, fontSizePt);
  const scaled: ContentSize = {
    widthPt: extent.widthPt * placement.scale,
    heightPt: extent.heightPt * placement.scale,
  };
  const size = fontSizePt * placement.scale;

  const origin = anchoredOrigin(placement, box, extent);
  // `drawText` places the baseline at `y`, and the anchored origin is the box's bottom edge.
  // Without this a footer anchored to the foot of the page hangs its descenders off the
  // paper.
  const baseline = {
    x: origin.x,
    y: origin.y + (scaled.heightPt - font.heightAtSize(size, { descender: false })),
  };
  const turned = rotatedOrigin(baseline, scaled, placement.rotationDegrees);

  page.drawText(text, {
    x: turned.x,
    y: turned.y,
    size,
    font,
    color: INK,
    opacity: placement.opacity,
    rotate: degrees(placement.rotationDegrees),
  });

  return { x: origin.x, y: origin.y, width: scaled.widthPt, height: scaled.heightPt };
}
