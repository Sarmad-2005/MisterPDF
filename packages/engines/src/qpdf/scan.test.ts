/**
 * Which pages are scans — FR-208, against qpdf's JSON written out by hand.
 *
 * The rules are the whole of what decides where a text layer goes, so each is pinned by the
 * page that breaks it: a page with a font, a page with two pictures, a picture with a mask or a
 * decode array, a fax-encoded scan, a picture that does not fill its page, one drawn rotated,
 * and content streams a naive reader would trip over.
 */

import { inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { pngOf } from '../images/png.js';
import { dotsPerInchOf, fillsBox, placementOf, planScan, type Box } from './scan.js';

type Objects = Record<string, unknown>;

/** A dump with one page, whose dictionary and picture the test shapes. */
function dump(
  page: Record<string, unknown> = {},
  image: Record<string, unknown> = {},
  extra: Objects = {},
): unknown {
  return {
    qpdf: [
      { jsonversion: 2 },
      {
        trailer: { value: { '/Root': '1 0 R', '/Size': 6 } },
        'obj:1 0 R': { value: { '/Type': '/Catalog', '/Pages': '2 0 R' } },
        'obj:2 0 R': { value: { '/Type': '/Pages', '/Kids': ['3 0 R'], '/Count': 1, '/MediaBox': [0, 0, 612, 792] } },
        'obj:3 0 R': {
          value: {
            '/Type': '/Page',
            '/Parent': '2 0 R',
            '/Resources': { '/XObject': { '/Im0': '4 0 R' } },
            '/Contents': '5 0 R',
            ...page,
          },
        },
        'obj:4 0 R': {
          stream: {
            dict: {
              '/Type': '/XObject',
              '/Subtype': '/Image',
              '/Width': 2550,
              '/Height': 3300,
              '/ColorSpace': '/DeviceGray',
              '/BitsPerComponent': 8,
              '/Filter': '/DCTDecode',
              ...image,
            },
          },
        },
        'obj:5 0 R': { stream: { dict: {} } },
        ...extra,
      },
    ],
  };
}

const LETTER: Box = [0, 0, 612, 792];
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('planScan', () => {
  it('finds a page that is one JPEG, inheriting its box from the page tree', () => {
    const plan = planScan(dump());
    expect(plan).toEqual({
      pageCount: 1,
      candidates: [
        {
          pageNumber: 1,
          rotate: 0,
          box: LETTER,
          contents: ['5 0 R'],
          image: { ref: '4 0 R', name: '/Im0', width: 2550, height: 3300, encoding: { kind: 'jpeg' } },
        },
      ],
    });
  });

  it('reads raw grey, RGB and one-bit pictures as pixels', () => {
    const flate = { '/Filter': '/FlateDecode' };
    expect(planScan(dump({}, flate))?.candidates[0]?.image.encoding).toEqual({ kind: 'pixels', channels: 1, bitsPerComponent: 8 });
    expect(planScan(dump({}, { ...flate, '/ColorSpace': '/DeviceRGB' }))?.candidates[0]?.image.encoding).toEqual({
      kind: 'pixels',
      channels: 3,
      bitsPerComponent: 8,
    });
    expect(planScan(dump({}, { '/Filter': undefined, '/BitsPerComponent': 1 }))?.candidates[0]?.image.encoding).toEqual({
      kind: 'pixels',
      channels: 1,
      bitsPerComponent: 1,
    });
  });

  it('reads an ICC profile for how many channels it has', () => {
    const plan = planScan(
      dump({}, { '/Filter': '/FlateDecode', '/ColorSpace': ['/ICCBased', '9 0 R'] }, { 'obj:9 0 R': { stream: { dict: { '/N': 3 } } } }),
    );
    expect(plan?.candidates[0]?.image.encoding).toEqual({ kind: 'pixels', channels: 3, bitsPerComponent: 8 });
  });

  it('takes a crop box over the media box, and the rotation from the page tree', () => {
    const plan = planScan(dump({ '/CropBox': [10, 10, 602, 782], '/Rotate': -90 }));
    expect(plan?.candidates[0]).toMatchObject({ box: [10, 10, 602, 782], rotate: 270 });
  });

  it('leaves a page with text alone: recognising it again would double every word', () => {
    const plan = planScan(dump({ '/Resources': { '/Font': { '/F1': '7 0 R' }, '/XObject': { '/Im0': '4 0 R' } } }));
    expect(plan).toMatchObject({ pageCount: 1, candidates: [] });
  });

  it('leaves a page with two pictures, or a drawing, alone', () => {
    expect(planScan(dump({ '/Resources': { '/XObject': { '/Im0': '4 0 R', '/Im1': '4 0 R' } } }))?.candidates).toEqual([]);
    expect(planScan(dump({ '/Resources': {} }))?.candidates).toEqual([]);
    expect(planScan(dump({}, { '/Subtype': '/Form' }))?.candidates).toEqual([]);
  });

  it('still finds a fax, JBIG2 or JPEG 2000 scan, as foreign, for the rasteriser to draw rather than guessing', () => {
    for (const filter of ['/CCITTFaxDecode', '/JBIG2Decode', '/JPXDecode', ['/FlateDecode', '/CCITTFaxDecode']]) {
      expect(planScan(dump({}, { '/Filter': filter }))?.candidates).toMatchObject([
        { pageNumber: 1, box: LETTER, image: { ref: '4 0 R', width: 2550, encoding: { kind: 'foreign' } } },
      ]);
    }
  });

  it('treats colour it does not read, a palette and inverted samples as foreign too', () => {
    for (const image of [
      { '/Filter': '/FlateDecode', '/ColorSpace': '/DeviceCMYK' },
      { '/Filter': '/FlateDecode', '/ColorSpace': ['/Indexed', '/DeviceRGB', 1, '9 0 R'], '/BitsPerComponent': 1 },
      { '/Filter': '/FlateDecode', '/Decode': [1, 0] },
      { '/Filter': '/FlateDecode', '/BitsPerComponent': 4 },
    ]) {
      expect(planScan(dump({}, image))?.candidates[0]?.image.encoding).toEqual({ kind: 'foreign' });
    }
  });

  it('does not treat a stencil mask as a scan', () => {
    expect(planScan(dump({}, { '/ImageMask': true }))).toMatchObject({ candidates: [] });
  });

  it('is undefined for a dump that is not one', () => {
    expect(planScan({})).toBeUndefined();
    expect(planScan({ qpdf: [{}, { trailer: { value: {} } }] })).toBeUndefined();
  });

  it('survives a page tree that points at itself', () => {
    const looped = dump({}, {}, { 'obj:2 0 R': { value: { '/Type': '/Pages', '/Kids': ['2 0 R', '3 0 R'], '/MediaBox': [0, 0, 612, 792] } } });
    expect(planScan(looped)?.pageCount).toBe(1);
  });
});

describe('placementOf and fillsBox', () => {
  it('follows cm through q and Q to the picture', () => {
    const matrix = placementOf(bytes('q 612 0 0 792 0 0 cm /Im0 Do Q'), '/Im0');
    expect(matrix).toEqual([612, 0, 0, 792, 0, 0]);
    expect(matrix !== undefined && fillsBox(matrix, LETTER)).toBe(true);
  });

  it('composes nested matrices the way a reader does', () => {
    const matrix = placementOf(bytes('0.5 0 0 0.5 0 0 cm q 2 0 0 2 0 0 cm 612 0 0 792 0 0 cm /Im0 Do Q'), '/Im0');
    expect(matrix).toEqual([612, 0, 0, 792, 0, 0]);
  });

  it('forgets a matrix a Q has restored', () => {
    const matrix = placementOf(bytes('q 2 0 0 2 0 0 cm Q 612 0 0 792 0 0 cm /Im0 Do'), '/Im0');
    expect(matrix).toEqual([612, 0, 0, 792, 0, 0]);
  });

  it('steps over strings, names, dictionaries and comments that look like operators', () => {
    const content = bytes('% 1 0 0 1 cm\n/P <</MCID 0>> BDC (q \\) cm) Tj <0a0b> Tj [(Q) 1 (Do)] TJ EMC q 612 0 0 792 0 0 cm /Im0 Do Q');
    expect(placementOf(content, '/Im0')).toEqual([612, 0, 0, 792, 0, 0]);
  });

  it('gives up on an inline image, whose data the syntax does not delimit', () => {
    expect(placementOf(bytes('BI /W 1 /H 1 ID \x00\xff EI q 612 0 0 792 0 0 cm /Im0 Do Q'), '/Im0')).toBeUndefined();
  });

  it('is undefined when the picture is never drawn', () => {
    expect(placementOf(bytes('q 612 0 0 792 0 0 cm Q'), '/Im0')).toBeUndefined();
  });

  it('refuses a picture with margins, one drawn turned, and one drawn mirrored', () => {
    expect(fillsBox([538, 0, 0, 697, 28, 72], LETTER)).toBe(false);
    expect(fillsBox([0, 792, -612, 0, 612, 0], LETTER)).toBe(false);
    expect(fillsBox([612, 0, 0, -792, 0, 792], LETTER)).toBe(false);
  });

  it('accepts the rounding a scanner makes of a page size', () => {
    expect(fillsBox([612.75, 0, 0, 792.75, 0, 0], LETTER)).toBe(true);
  });

  it('works out the resolution from the picture and the page', () => {
    expect(dotsPerInchOf(2550, LETTER)).toBe(300);
  });
});

describe('pngOf', () => {
  /** The rows a PNG holds, without their filter bytes. */
  function rowsOf(png: Uint8Array, rowBytes: number): Uint8Array {
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    let at = 8;
    const data: Uint8Array[] = [];
    while (at < png.length) {
      const length = view.getUint32(at);
      const type = new TextDecoder().decode(png.subarray(at + 4, at + 8));
      if (type === 'IDAT') data.push(png.subarray(at + 8, at + 8 + length));
      at += 12 + length;
    }
    const raw = inflateSync(Buffer.concat(data));
    const rows: number[] = [];
    for (let row = 0; row * (rowBytes + 1) < raw.length; row += 1) {
      expect(raw[row * (rowBytes + 1)]).toBe(0);
      rows.push(...raw.subarray(row * (rowBytes + 1) + 1, (row + 1) * (rowBytes + 1)));
    }
    return Uint8Array.from(rows);
  }

  it('writes grey, RGB and one-bit pixels as the PNG of the same picture', () => {
    const grey = Uint8Array.from([0, 64, 128, 255, 10, 20]);
    const png = pngOf(grey, 3, 2, { kind: 'pixels', channels: 1, bitsPerComponent: 8 }, 300);
    expect(png?.subarray(0, 8)).toEqual(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png === undefined ? undefined : rowsOf(png, 3)).toEqual(grey);

    const rgb = Uint8Array.from({ length: 2 * 2 * 3 }, (_, i) => i * 10);
    const colour = pngOf(rgb, 2, 2, { kind: 'pixels', channels: 3, bitsPerComponent: 8 }, 300);
    expect(colour?.[25]).toBe(2);
    expect(colour === undefined ? undefined : rowsOf(colour, 6)).toEqual(rgb);

    const bits = Uint8Array.from([0b10100000, 0b01010000]);
    const bilevel = pngOf(bits, 4, 2, { kind: 'pixels', channels: 1, bitsPerComponent: 1 }, 300);
    expect(bilevel?.[24]).toBe(1);
    expect(bilevel === undefined ? undefined : rowsOf(bilevel, 1)).toEqual(bits);
  });

  it('records the resolution, so the recogniser knows how large the text is', () => {
    const png = pngOf(new Uint8Array(1), 1, 1, { kind: 'pixels', channels: 1, bitsPerComponent: 8 }, 300);
    const at = png === undefined ? -1 : Buffer.from(png).indexOf('pHYs');
    expect(at).toBeGreaterThan(0);
    expect(png === undefined ? 0 : new DataView(png.buffer).getUint32(at + 4)).toBe(11811);
  });

  it('is undefined for pixel data shorter than its dimensions', () => {
    expect(pngOf(new Uint8Array(5), 3, 2, { kind: 'pixels', channels: 1, bitsPerComponent: 8 }, 300)).toBeUndefined();
  });
});
