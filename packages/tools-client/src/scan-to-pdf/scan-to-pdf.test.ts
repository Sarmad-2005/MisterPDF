/**
 * Scan to PDF — FR-126, HW-01.
 *
 * The photographs are drawn: a sheet of known corners, at an angle, on a darker surface, encoded
 * as a JPEG the way a camera would. The browser's decoder and encoder run through
 * `@napi-rs/canvas`, so the tool's real path — decode, find, warp, encode, embed — is what runs.
 *
 * The camera, and the fallback to upload when it is refused, are the route's: see
 * `apps/web/src/islands/scan/camera.test.ts`. By the time anything reaches this tool a capture is a
 * JPEG like any other, which is the point.
 */

import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ToolOutput } from '@misterpdf/core';

import { encryptedPdf, onePixelJpg, truncatedPng } from '../pdf-lib/fixtures.js';
import { installNodeCanvas } from '../testing/canvas.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import {
  convexHull,
  findSheet,
  greyAtSearchSize,
  orderedQuad,
  otsuThreshold,
  scaledQuad,
  simplifyToFour,
  type Point,
  type Quad,
} from './edges.js';
import { browserCodec, type ScanCodec } from './pixels.js';
import { runScanToPdf, scanToPdf, type ScanToPdfOptions } from './scan-to-pdf.js';
import { homography, outputSizeFor, project, warpQuad, type RgbaImage } from './warp.js';

// Before each test rather than once: the generated INV-6 block unstubs every global after each of
// its tests, which would take the canvas away from the ones that follow.
beforeEach(() => {
  installNodeCanvas();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const STRAIGHTEN: ScanToPdfOptions = Object.freeze({ straighten: true, pageSize: 'fit' });
const AS_IS: ScanToPdfOptions = Object.freeze({ straighten: false, pageSize: 'fit' });

/** A sheet photographed at an angle: tilted about twelve degrees, and narrower at the far end. */
const TILTED: Quad = Object.freeze({
  topLeft: { x: 150, y: 90 },
  topRight: { x: 610, y: 150 },
  bottomRight: { x: 560, y: 760 },
  bottomLeft: { x: 90, y: 700 },
});

/** Draw a sheet with lines of "text" on a dark, slightly noisy surface, as a JPEG. */
async function photograph(width: number, height: number, sheet: Quad | undefined): Promise<Uint8Array> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = 'rgb(70, 60, 50)';
  context.fillRect(0, 0, width, height);
  let seed = 11;
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      const shade = 55 + (seed % 30);
      context.fillStyle = `rgb(${shade}, ${shade - 8}, ${shade - 16})`;
      context.fillRect(x, y, 4, 4);
    }
  }
  if (sheet !== undefined) {
    context.fillStyle = 'rgb(240, 238, 232)';
    context.beginPath();
    context.moveTo(sheet.topLeft.x, sheet.topLeft.y);
    context.lineTo(sheet.topRight.x, sheet.topRight.y);
    context.lineTo(sheet.bottomRight.x, sheet.bottomRight.y);
    context.lineTo(sheet.bottomLeft.x, sheet.bottomLeft.y);
    context.closePath();
    context.fill();
    // Lines of text, as dark strokes across the sheet's interior.
    context.strokeStyle = 'rgb(30, 30, 30)';
    context.lineWidth = 4;
    for (let line = 1; line < 10; line += 1) {
      const t = line / 10;
      const from = { x: sheet.topLeft.x + (sheet.bottomLeft.x - sheet.topLeft.x) * t, y: sheet.topLeft.y + (sheet.bottomLeft.y - sheet.topLeft.y) * t };
      const to = { x: sheet.topRight.x + (sheet.bottomRight.x - sheet.topRight.x) * t, y: sheet.topRight.y + (sheet.bottomRight.y - sheet.topRight.y) * t };
      context.beginPath();
      context.moveTo(from.x + (to.x - from.x) * 0.1, from.y + (to.y - from.y) * 0.1);
      context.lineTo(from.x + (to.x - from.x) * 0.8, from.y + (to.y - from.y) * 0.8);
      context.stroke();
    }
  }
  return new Uint8Array(await canvas.encode('jpeg', 92));
}

/** A codec that records the size of every page it was asked to encode. */
function recordingCodec(sizes: { width: number; height: number }[]): ScanCodec {
  return {
    decode: browserCodec.decode,
    encode: (image, quality) => {
      sizes.push({ width: image.width, height: image.height });
      return browserCodec.encode(image, quality);
    },
  };
}

async function run(
  images: readonly Uint8Array[],
  options: ScanToPdfOptions,
  codec: ScanCodec = browserCodec,
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  const documents = images.map((bytes, index) => document_(bytes, `page-${index + 1}.jpg`, 'jpg'));
  return runScanToPdf(inputOf(documents), options, ctx, codec);
}

async function pageSizesOf(output: ToolOutput): Promise<{ width: number; height: number }[]> {
  const bytes = output.documents[0]?.bytes;
  if (bytes === undefined) expect.unreachable('a PDF was produced');
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  return document.getPages().map((page) => page.getSize());
}

function near(found: Point, expected: Point, tolerance: number): boolean {
  return Math.hypot(found.x - expected.x, found.y - expected.y) <= tolerance;
}

describe('finding the sheet', () => {
  it('finds a tilted sheet’s four corners, clockwise from the top left', async () => {
    const picture = await browserCodec.decode(await photograph(700, 850, TILTED), 'jpg', 4096);
    const { image, scale } = greyAtSearchSize(picture.data, picture.width, picture.height);
    const found = findSheet(image);
    expect(found).toBeDefined();
    if (found === undefined) return;
    const quad = scaledQuad(found, scale);
    // Within 3% of the frame's long edge: a corner off by that much is a sliver of table.
    const tolerance = 0.03 * 850;
    expect(near(quad.topLeft, TILTED.topLeft, tolerance)).toBe(true);
    expect(near(quad.topRight, TILTED.topRight, tolerance)).toBe(true);
    expect(near(quad.bottomRight, TILTED.bottomRight, tolerance)).toBe(true);
    expect(near(quad.bottomLeft, TILTED.bottomLeft, tolerance)).toBe(true);
  });

  it('finds a sheet turned forty degrees, where diagonal extremes would not', async () => {
    const centre = { x: 400, y: 400 };
    const corner = (angle: number, rx: number, ry: number): Point => {
      const a = (angle * Math.PI) / 180;
      return {
        x: centre.x + rx * Math.cos(a) - ry * Math.sin(a),
        y: centre.y + rx * Math.sin(a) + ry * Math.cos(a),
      };
    };
    const turned: Quad = {
      topLeft: corner(40, -200, -260),
      topRight: corner(40, 200, -260),
      bottomRight: corner(40, 200, 260),
      bottomLeft: corner(40, -200, 260),
    };
    const picture = await browserCodec.decode(await photograph(800, 800, turned), 'jpg', 4096);
    const { image, scale } = greyAtSearchSize(picture.data, picture.width, picture.height);
    const found = findSheet(image);
    expect(found).toBeDefined();
    if (found === undefined) return;
    const corners = Object.values(scaledQuad(found, scale));
    for (const expected of Object.values(turned)) {
      expect(corners.some((point) => near(point, expected, 0.03 * 800))).toBe(true);
    }
  });

  it('finds nothing in a picture with no sheet in it', async () => {
    const picture = await browserCodec.decode(await photograph(400, 400, undefined), 'jpg', 4096);
    expect(findSheet(greyAtSearchSize(picture.data, picture.width, picture.height).image)).toBeUndefined();
  });

  it('finds nothing to cut from a sheet that already fills the frame', async () => {
    const full: Quad = { topLeft: { x: 0, y: 0 }, topRight: { x: 400, y: 0 }, bottomRight: { x: 400, y: 500 }, bottomLeft: { x: 0, y: 500 } };
    const picture = await browserCodec.decode(await photograph(400, 500, full), 'jpg', 4096);
    expect(findSheet(greyAtSearchSize(picture.data, picture.width, picture.height).image)).toBeUndefined();
  });
});

describe('the geometry', () => {
  it('splits a two-level picture between its levels', () => {
    const data = new Uint8Array(100).map((_unused, index) => (index < 60 ? 40 : 220));
    const threshold = otsuThreshold({ width: 10, height: 10, data });
    expect(threshold).toBeGreaterThanOrEqual(40);
    expect(threshold).toBeLessThan(220);
  });

  it('reduces a hull to the four corners that matter', () => {
    // A rectangle with a dent's worth of extra points along each side.
    const points: Point[] = [];
    for (let x = 0; x <= 100; x += 10) points.push({ x, y: 0 }, { x, y: 60 });
    for (let y = 0; y <= 60; y += 10) points.push({ x: 0, y }, { x: 100, y });
    points.push({ x: 50, y: -1 });
    const four = simplifyToFour(convexHull(points));
    const quad = four === undefined ? undefined : orderedQuad(four);
    expect(quad).toEqual({
      topLeft: { x: 0, y: 0 },
      topRight: { x: 100, y: 0 },
      bottomRight: { x: 100, y: 60 },
      bottomLeft: { x: 0, y: 60 },
    });
  });

  it('maps the page’s corners exactly onto the sheet’s', () => {
    const { width, height } = outputSizeFor(TILTED);
    const h = homography(
      [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
      [TILTED.topLeft, TILTED.topRight, TILTED.bottomRight, TILTED.bottomLeft],
    );
    expect(h).toBeDefined();
    if (h === undefined) return;
    const mapped = project(h, { x: width, y: height });
    expect(mapped.x).toBeCloseTo(TILTED.bottomRight.x, 6);
    expect(mapped.y).toBeCloseTo(TILTED.bottomRight.y, 6);
  });

  it('cuts an upright quad out as a plain crop', () => {
    const width = 20;
    const height = 10;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([x * 10, y * 20, 0, 255], (y * width + x) * 4);
    const source: RgbaImage = { width, height, data };
    const cut = warpQuad(source, { topLeft: { x: 5, y: 2 }, topRight: { x: 15, y: 2 }, bottomRight: { x: 15, y: 8 }, bottomLeft: { x: 5, y: 8 } });
    expect(cut?.width).toBe(10);
    expect(cut?.height).toBe(6);
    // The cut's first pixel is the source's pixel (5, 2).
    expect([...(cut?.data.slice(0, 4) ?? [])]).toEqual([50, 40, 0, 255]);
  });

  it('refuses a quad no homography fits', () => {
    const line: Quad = { topLeft: { x: 0, y: 0 }, topRight: { x: 5, y: 0 }, bottomRight: { x: 10, y: 0 }, bottomLeft: { x: 15, y: 0 } };
    expect(warpQuad({ width: 2, height: 2, data: new Uint8ClampedArray(16) }, line)).toBeUndefined();
  });
});

describe('happy path', () => {
  it('makes one PDF with a page per picture, in the order given', async () => {
    const pictures = [await photograph(300, 400, undefined), await photograph(500, 300, undefined), await photograph(320, 320, undefined)];
    const output = await run(pictures, AS_IS);
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.format).toBe('pdf');
    expect(output.documents[0]?.suggestedName).toBe('page-1.pdf');
    expect(await pageSizesOf(output)).toEqual([
      { width: 300, height: 400 },
      { width: 500, height: 300 },
      { width: 320, height: 320 },
    ]);
  });

  it('cuts each sheet out and squares it up when asked', async () => {
    const sizes: { width: number; height: number }[] = [];
    await run([await photograph(700, 850, TILTED)], STRAIGHTEN, recordingCodec(sizes));
    const page = sizes[0];
    expect(page).toBeDefined();
    // The sheet is about 465 wide and 610 tall; the photograph was 700 by 850.
    expect(page?.width).toBeGreaterThan(430);
    expect(page?.width).toBeLessThan(500);
    expect(page?.height).toBeGreaterThan(570);
    expect(page?.height).toBeLessThan(650);
  });

  it('keeps a picture whole when there is no sheet to find, rather than refusing it', async () => {
    const sizes: { width: number; height: number }[] = [];
    await run([await photograph(400, 300, undefined)], STRAIGHTEN, recordingCodec(sizes));
    expect(sizes).toEqual([{ width: 400, height: 300 }]);
  });

  it('keeps every picture whole when straightening is off', async () => {
    const sizes: { width: number; height: number }[] = [];
    await run([await photograph(700, 850, TILTED)], AS_IS, recordingCodec(sizes));
    expect(sizes).toEqual([{ width: 700, height: 850 }]);
  });

  it('turns each A4 page to match its picture', async () => {
    const output = await run([await photograph(300, 400, undefined), await photograph(400, 300, undefined)], {
      straighten: false,
      pageSize: 'a4',
    });
    const [portrait, landscape] = await pageSizesOf(output);
    expect(portrait?.height).toBeGreaterThan(portrait?.width ?? Infinity);
    expect(landscape?.width).toBeGreaterThan(landscape?.height ?? Infinity);
    expect(Math.round(portrait?.width ?? 0)).toBe(595);
  });

  it('reports progress per picture, then the assembly', async () => {
    const { ctx, progress } = recordingContext();
    const pictures = [document_(onePixelJpg(), 'a.jpg', 'jpg'), document_(onePixelJpg(), 'b.jpg', 'jpg')];
    await runScanToPdf(inputOf(pictures), AS_IS, ctx);
    expect(progress.filter((report) => report.determinacy === 'determinate').map((report) => ('completed' in report ? report.completed : -1))).toEqual([0, 1, 2]);
    expect(progress.at(-1)).toEqual({ determinacy: 'indeterminate', stage: 'assemble' });
  });
});

describe('what it refuses', () => {
  it('refuses a damaged picture as damaged', async () => {
    const error = await refusalOf(scanToPdf, inputOf([document_(truncatedPng(), 'bad.png', 'png')]), AS_IS);
    expect(error?.kind).toBe('CorruptDocument');
  });

  it('refuses a PDF, encrypted or not: it takes pictures of pages, not documents', async () => {
    const error = await refusalOf(scanToPdf, inputOf([document_(await encryptedPdf())]), AS_IS);
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('refuses nothing at all', async () => {
    expect((await refusalOf(scanToPdf, inputOf([]), AS_IS))?.kind).toBe('InvalidInput');
  });

  it('reports running out of memory as that, not as damage', async () => {
    const exhausted: ScanCodec = { ...browserCodec, decode: () => Promise.reject(new RangeError('allocation failed')) };
    const { ctx } = recordingContext();
    const outcome: unknown = await runScanToPdf(inputOf([document_(onePixelJpg(), 'a.jpg', 'jpg')]), AS_IS, ctx, exhausted).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(outcome).toMatchObject({ error: { kind: 'OutOfMemory' } });
  });

  it('stops between pictures when cancelled', async () => {
    const controller = new AbortController();
    let decoded = 0;
    const counting: ScanCodec = {
      ...browserCodec,
      decode: (bytes, format, edge) => {
        decoded += 1;
        controller.abort();
        return browserCodec.decode(bytes, format, edge);
      },
    };
    const { ctx } = recordingContext(controller.signal);
    const pictures = [1, 2, 3].map((n) => document_(onePixelJpg(), `${n}.jpg`, 'jpg'));
    const outcome: unknown = await runScanToPdf(inputOf(pictures), AS_IS, ctx, counting).then(
      () => 'finished',
      (error: unknown) => error,
    );
    expect(outcome).not.toBe('finished');
    expect(decoded).toBe(1);
  });
});

describeToolInvariants({
  directory: 'scan-to-pdf',
  shared: ['jpg-to-pdf', 'pdf-lib'],
  run: async () => scanToPdf.run(inputOf([document_(await photograph(300, 400, undefined), 'scan.jpg', 'jpg')]), STRAIGHTEN, recordingContext().ctx),
  refuse: async () => scanToPdf.run(inputOf([document_(truncatedPng(), 'bad.png', 'png')]), AS_IS, recordingContext().ctx),
});
