/**
 * The preview's idea of a signature's size, held to the tool's — FR-118.
 */

import { describe, expect, it } from 'vitest';

import { imageExtentOn, textExtentOn } from './extent.js';

describe('an image signature', () => {
  it('is as large as fits the page, keeping its shape', () => {
    // A 3:1 signature on a portrait page fits the width.
    expect(imageExtentOn({ width: 300, height: 100 }, { widthPt: 600, heightPt: 800 })).toEqual({
      widthFraction: 1,
      heightFraction: 200 / 800,
    });
    // A tall one fits the height.
    expect(imageExtentOn({ width: 100, height: 400 }, { widthPt: 600, heightPt: 800 })).toEqual({
      widthFraction: 200 / 600,
      heightFraction: 1,
    });
  });

  it('is nothing, rather than a division by zero, for an image or page with no size', () => {
    expect(imageExtentOn({ width: 0, height: 10 }, { widthPt: 600, heightPt: 800 })).toEqual({
      widthFraction: 0,
      heightFraction: 0,
    });
    expect(imageExtentOn({ width: 10, height: 10 }, { widthPt: 0, heightPt: 800 })).toEqual({
      widthFraction: 0,
      heightFraction: 0,
    });
  });
});

describe('a typed signature', () => {
  it('is its measured width, and a line of Times Italic tall', () => {
    const extent = textExtentOn(150, 30, { widthPt: 600, heightPt: 800 });
    expect(extent.widthFraction).toBeCloseTo(0.25);
    expect(extent.heightFraction).toBeCloseTo((30 * 0.9) / 800);
  });

  it('agrees with the tool about the height of a line', () => {
    // pdf-lib's `heightAtSize(100)` for the standard Times-Italic is 90, measured; this package
    // cannot import pdf-lib to ask it (FR-501), so the figure is pinned here instead.
    expect(textExtentOn(0, 100, { widthPt: 1, heightPt: 1 }).heightFraction).toBeCloseTo(90);
  });
});
