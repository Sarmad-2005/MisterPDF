/**
 * Tiling — FR-109.
 *
 * Two claims. A tiled page is a grid of cells that exactly covers it, with no gap and no
 * overlap; and tiling off produces one cell that *is* the page, which is what lets the
 * watermark tool have a single draw loop rather than two branches that drift apart.
 */

import { describe, expect, it } from 'vitest';

import { NO_TILING, tilesOf, tilingIsValid, type WatermarkTiling } from './tiling.js';

const A4 = Object.freeze({ x: 0, y: 0, width: 600, height: 800 });

const grid = (columns: number, rows: number): WatermarkTiling => ({
  enabled: true,
  columns,
  rows,
});

describe('tiling off', () => {
  it('produces one cell, which is the whole page', () => {
    // The property the single draw loop depends on.
    expect(tilesOf(A4, NO_TILING)).toEqual([A4]);
  });

  it('ignores the counts when it is off', () => {
    expect(tilesOf(A4, { enabled: false, columns: 9, rows: 9 })).toEqual([A4]);
  });
});

describe('the grid covers the page exactly', () => {
  it('produces one cell per position', () => {
    expect(tilesOf(A4, grid(3, 4))).toHaveLength(12);
  });

  it('divides the page without gaps or overlap', () => {
    const tiles = tilesOf(A4, grid(3, 4));
    const area = tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0);
    expect(area).toBeCloseTo(A4.width * A4.height, 6);
    for (const tile of tiles) {
      expect(tile.width).toBeCloseTo(200, 6);
      expect(tile.height).toBeCloseTo(200, 6);
    }
  });

  it('stays inside the page on every edge', () => {
    for (const tile of tilesOf(A4, grid(5, 5))) {
      expect(tile.x).toBeGreaterThanOrEqual(A4.x - 1e-9);
      expect(tile.y).toBeGreaterThanOrEqual(A4.y - 1e-9);
      expect(tile.x + tile.width).toBeLessThanOrEqual(A4.x + A4.width + 1e-9);
      expect(tile.y + tile.height).toBeLessThanOrEqual(A4.y + A4.height + 1e-9);
    }
  });

  it('counts rows from the top, as a person reads a grid', () => {
    // PDF measures Y upward, so the first row is the *highest* cell. Counting from the bottom
    // would make a two-row tiling put row one under row two, which nobody would call a bug and
    // everybody would notice.
    const tiles = tilesOf(A4, grid(1, 2));
    expect(tiles[0]?.y).toBeCloseTo(400, 6);
    expect(tiles[1]?.y).toBeCloseTo(0, 6);
  });

  it('respects a page box that does not start at the origin', () => {
    // A cropped page: the grid covers what a reader displays, not the sheet.
    const cropped = { x: 50, y: 100, width: 200, height: 400 };
    const tiles = tilesOf(cropped, grid(2, 2));
    expect(tiles).toHaveLength(4);
    expect(tiles[0]).toEqual({ x: 50, y: 300, width: 100, height: 200 });
    expect(tiles[3]).toEqual({ x: 150, y: 100, width: 100, height: 200 });
  });

  it('handles a single-cell grid as the page itself', () => {
    expect(tilesOf(A4, grid(1, 1))).toEqual([A4]);
  });
});

describe('what a grid may be', () => {
  it('accepts a grid off, whatever its counts', () => {
    expect(tilingIsValid({ enabled: false, columns: 0, rows: -5 })).toBe(true);
  });

  it('accepts a reasonable grid', () => {
    expect(tilingIsValid(grid(1, 1))).toBe(true);
    expect(tilingIsValid(grid(4, 6))).toBe(true);
    expect(tilingIsValid(grid(20, 20))).toBe(true);
  });

  it.each([
    ['no columns', grid(0, 2)],
    ['no rows', grid(2, 0)],
    ['a negative count', grid(-1, 2)],
    ['a fractional count', grid(1.5, 2)],
    ['a count that is not a number', grid(Number.NaN, 2)],
  ])('refuses %s', (_name, tiling) => {
    expect(tilingIsValid(tiling)).toBe(false);
  });

  it('refuses a grid large enough to make the file unopenable', () => {
    // Each tile is its own set of content-stream operators, so a 50-by-50 grid over a 500-page
    // document is more than a million draw calls (HW-02). Refused rather than clamped: a
    // person who asked for a grid they cannot have should be told, not quietly given another.
    expect(tilingIsValid(grid(50, 50))).toBe(false);
    expect(tilingIsValid(grid(20, 21))).toBe(false);
  });
});
