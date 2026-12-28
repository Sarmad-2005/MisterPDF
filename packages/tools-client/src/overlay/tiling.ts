/**
 * Repeating a watermark across a page — FR-109.
 *
 * FR-109 asks for tiling, and the whole of it is this: divide the page into a grid of cells
 * and place the content inside each one, using the same anchor and the same offsets the
 * untiled case uses. A tile is a `PageBox`, so `anchoredOrigin` positions content in a cell
 * exactly as it positions content on a page, and nothing about the drawing code knows whether
 * it is drawing one watermark or forty.
 *
 * That reuse is the design. The alternative — a tiling path that computed positions itself —
 * would be a second implementation of the anchor, and it would disagree with the preview the
 * first time somebody set an offset.
 *
 * ## Why the content is sized against the page and placed against the cell
 *
 * Because they answer different questions. "How big is the watermark" is about the page: four
 * across should be a quarter of the page each. "Where in its cell does it sit" is the anchor,
 * which is what lets a tiled watermark be nudged as a whole. Sizing against the cell as well
 * would make the watermark a quarter of a quarter and the grid would shrink into the corner.
 *
 * Pure arithmetic over numbers, tested directly.
 */

import type { PageBox } from '@misterpdf/core';

/** How a watermark repeats. Plain data: it is part of a tool's options (DC-06, FR-601). */
export interface WatermarkTiling {
  readonly enabled: boolean;
  /** How many across. Ignored when `enabled` is false. */
  readonly columns: number;
  /** How many down. */
  readonly rows: number;
}

/**
 * The most tiles one page may be given.
 *
 * A ceiling rather than a preference. Each tile is its own set of content-stream operators,
 * and an image tile is a reference to an embedded image, so a 50-by-50 grid over a 500-page
 * document is 1.25 million draw calls and a file that no longer opens on a phone (HW-02). The
 * bound is per page because that is where the work is, and it is checked rather than clamped:
 * a person who asked for a grid they cannot have should be told (UI-10), not quietly given a
 * different one.
 */
const MAXIMUM_TILES_PER_PAGE = 400; // config-exempt: a draw-call ceiling, not a setting

/** No repeat: one watermark, where the placement says. */
export const NO_TILING: WatermarkTiling = Object.freeze({
  enabled: false,
  columns: 1,
  rows: 1,
});

/**
 * Is this grid one a page can be given?
 *
 * Returns the reason as a boolean rather than a `ToolError`, because the caller is a tool that
 * already owns the error taxonomy for its own options and this is one of three things it
 * checks together. The bounds are the interesting part, not the plumbing.
 */
export function tilingIsValid(tiling: WatermarkTiling): boolean {
  if (!tiling.enabled) return true;
  if (!Number.isSafeInteger(tiling.columns) || !Number.isSafeInteger(tiling.rows)) return false;
  if (tiling.columns < 1 || tiling.rows < 1) return false;
  return tiling.columns * tiling.rows <= MAXIMUM_TILES_PER_PAGE;
}

/**
 * The cells to draw into, in reading order.
 *
 * One cell — the whole page — when tiling is off, which is what lets the caller have a single
 * loop. A tool with `if (tiling) { ... } else { ... }` around two nearly identical draw calls
 * is a tool where the two branches drift.
 */
export function tilesOf(box: PageBox, tiling: WatermarkTiling): readonly PageBox[] {
  if (!tiling.enabled) return [box];

  const width = box.width / tiling.columns;
  const height = box.height / tiling.rows;
  const cells: PageBox[] = [];

  for (let row = 0; row < tiling.rows; row += 1) {
    for (let column = 0; column < tiling.columns; column += 1) {
      cells.push({
        x: box.x + column * width,
        // Rows are counted from the top, because that is how a person reads a grid, and PDF
        // measures Y upward — so row 0 is the highest cell rather than the lowest.
        y: box.y + box.height - (row + 1) * height,
        width,
        height,
      });
    }
  }

  return cells;
}
