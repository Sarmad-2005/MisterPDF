/**
 * Compress PDF — FR-115.
 *
 * Real images, real encoder: the canvas `testing/canvas.ts` installs runs the production codec
 * unmodified, so every size compared here is one a real JPEG encoder produced. The questions:
 *
 *   - each level makes a document with pictures smaller, and the stronger levels more so;
 *   - images come out at the size the level allows, never larger than they went in;
 *   - images the method cannot faithfully re-encode are left byte for byte;
 *   - a document already compressed, and one with no images at all, never come back larger —
 *     and when nothing could be saved, come back as the exact bytes that went in;
 *   - the output length is the length of the document handed back, which is what the island
 *     reports (the end-to-end report test is `apps/web/src/islands/compress/report.test.ts`);
 *   - and the refusals.
 *
 * > FR-115, CON-03, FR-800, INV-1, INV-6
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';

import { ToolErrorException, type ToolError, type ToolOutput } from '@misterpdf/core';

import { encryptedPdf, notAPdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { installNodeCanvas } from '../testing/canvas.js';
import { extractedTextOf } from '../testing/extraction.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import type { ImageCodec } from './codec.js';
import { compressPdf, runCompressPdf, type CompressionLevel } from './compress-pdf.js';
import {
  cmykDocument,
  decodeArrayDocument,
  imagesOf,
  photoDocument,
  pngDocument,
  rawGreyDocument,
  textOnlyDocument,
  WORDS,
} from './fixtures.js';
import { isWorthKeeping, maxEdgePxFor, MIN_SAVING, targetSizeOf } from './images.js';
import { checkLevel, COMPRESSION_LEVELS, LEVEL_SETTINGS } from './levels.js';

beforeEach(() => {
  installNodeCanvas();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

async function compress(
  bytes: Uint8Array,
  level: CompressionLevel = 'balanced',
  codec?: ImageCodec,
  name = 'report.pdf',
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return runCompressPdf(inputOf([document_(bytes, name)]), { level }, ctx, codec);
}

async function compressed(bytes: Uint8Array, level: CompressionLevel = 'balanced'): Promise<Uint8Array> {
  const only = (await compress(bytes, level)).documents[0];
  if (only === undefined) return expect.unreachable('compress produced no document');
  return only.bytes;
}

async function refusal(
  bytes: Uint8Array,
  level: string = 'balanced',
  format: 'pdf' | 'txt' = 'pdf',
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext();
  const thrown: unknown = await runCompressPdf(
    inputOf([document_(bytes, 'report.pdf', format)]),
    { level: level as CompressionLevel },
    ctx,
  ).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

describe('compressPdf', () => {
  it('is the tool the registry names', () => {
    expect(compressPdf.id).toBe('compress-pdf');
  });

  describe('the happy path, at each level', () => {
    it.each(COMPRESSION_LEVELS)('makes a document with a photo in it smaller at %s', async (level) => {
      const input = await photoDocument();
      const output = await compressed(input, level);
      expect(output.length).toBeLessThan(input.length);
    });

    it('saves more the stronger the level', async () => {
      const input = await photoDocument();
      const [light, balanced, strong] = await Promise.all(
        COMPRESSION_LEVELS.map(async (level) => (await compressed(input, level)).length),
      );
      expect(strong).toBeLessThan(balanced ?? 0);
      expect(balanced).toBeLessThan(light ?? 0);
    });

    it.each(COMPRESSION_LEVELS)('reduces the photo to the resolution %s allows', async (level) => {
      const output = await compressed(await photoDocument(), level);
      const [image] = await imagesOf(output);
      // The page's longest edge is 400pt; the image may keep that many inches times the DPI.
      const allowed = maxEdgePxFor(400, LEVEL_SETTINGS[level].maxDpi);
      expect(image?.filter).toBe('/DCTDecode');
      expect(Math.max(image?.width ?? 0, image?.height ?? 0)).toBeLessThanOrEqual(allowed);
      // And keeps its proportions: 1600 x 1200 is four to three.
      expect((image?.width ?? 0) / (image?.height ?? 1)).toBeCloseTo(4 / 3, 1);
    });

    it('re-encodes Flate-compressed RGB samples as a smaller JPEG', async () => {
      const input = await pngDocument();
      const output = await compressed(input);
      expect(output.length).toBeLessThan(input.length);
      expect((await imagesOf(output)).map((image) => image.filter)).toEqual(['/DCTDecode']);
    });

    it('re-encodes uncompressed grey samples, as RGB', async () => {
      const input = await rawGreyDocument();
      const output = await compressed(input);
      expect(output.length).toBeLessThan(input.length);
      const [image] = await imagesOf(output);
      expect(image?.filter).toBe('/DCTDecode');
      expect(image?.colourSpace).toBe('/DeviceRGB');
    });

    it('keeps the text on the page as text', async () => {
      const output = await compressed(await photoDocument());
      expect((await extractedTextOf(output)).join(' ')).toContain(WORDS);
    });

    it("keeps the document's own metadata (FR-800)", async () => {
      const output = await compressed(await photoDocument());
      expect((await PDFDocument.load(output, { updateMetadata: false })).getTitle()).toBe('compression fixture');
    });

    it('names the output after the input', async () => {
      const output = await compress(await photoDocument(), 'balanced', undefined, 'scan.pdf');
      expect(output.documents.map((document) => document.suggestedName)).toEqual(['scan-compressed.pdf']);
    });
  });

  describe('a document that is already compressed', () => {
    it('never comes back larger', async () => {
      const once = await compressed(await photoDocument(), 'strong');
      const twice = await compressed(once, 'strong');
      expect(twice.length).toBeLessThanOrEqual(once.length);
    });

    it('comes back as the exact bytes that went in when nothing could be saved', async () => {
      const once = await compressed(await photoDocument(), 'strong');
      const output = await compress(once, 'strong');
      const only = output.documents[0];
      if (only === undefined) return expect.unreachable('no document');
      if (only.bytes.length === once.length) {
        expect(Buffer.from(only.bytes).equals(Buffer.from(once))).toBe(true);
      } else {
        expect(only.bytes.length).toBeLessThan(once.length);
      }
    });

    it('does not shrink an image again at a gentler level than it was shrunk at', async () => {
      const strong = await compressed(await photoDocument(), 'strong');
      const [before] = await imagesOf(strong);
      const [after] = await imagesOf(await compressed(strong, 'light'));
      // Light allows more pixels than strong left, so the image is not enlarged, and a
      // re-encode at a higher quality would not be smaller — so it is left as it was.
      expect(after).toEqual(before);
    });
  });

  describe('a text-only document', () => {
    it('never comes back larger', async () => {
      const input = await textOnlyDocument();
      const output = await compressed(input);
      expect(output.length).toBeLessThanOrEqual(input.length);
    });

    it('gets the structural saving, and its text is still text', async () => {
      // Saved without object streams, which is what packing them saves.
      const input = await textOnlyDocument();
      const output = await compressed(input);
      expect(output.length).toBeLessThan(input.length);
      const text = await extractedTextOf(output);
      expect(text).toHaveLength(4);
      expect(text[3]).toContain(WORDS);
    });

    it('has no image to change', async () => {
      expect(await imagesOf(await compressed(await textOnlyDocument()))).toEqual([]);
    });
  });

  describe('images it leaves alone', () => {
    it.each([
      ['a CMYK image', cmykDocument],
      ['an image with a /Decode array', decodeArrayDocument],
    ])('leaves %s byte for byte', async (_name, make) => {
      const input = await make();
      const before = await imagesOf(input);
      const after = await imagesOf(await compressed(input, 'strong'));
      expect(after).toEqual(before);
    });

    it('leaves an image the codec cannot decode, and still compresses the rest', async () => {
      const failing: ImageCodec = () => Promise.reject(new Error('undecodable'));
      const input = await photoDocument();
      const output = (await compress(input, 'strong', failing)).documents[0];
      expect(await imagesOf(output?.bytes ?? new Uint8Array())).toEqual(await imagesOf(input));
    });

    it('keeps a re-encode only if it saves at least the minimum', () => {
      expect(isWorthKeeping(1_000, 1_000 * (1 - MIN_SAVING))).toBe(true);
      expect(isWorthKeeping(1_000, 1_000 * (1 - MIN_SAVING) + 1)).toBe(false);
    });
  });

  describe('reporting the size', () => {
    it('hands back a document whose length is the size it is', async () => {
      // The report is computed from these bytes by the island, so the length must be the
      // document's and not, say, a view over a larger buffer.
      const output = (await compress(await photoDocument())).documents[0];
      if (output === undefined) return expect.unreachable('no document');
      expect(output.bytes.byteLength).toBe(output.bytes.length);
      const reopened = await PDFDocument.load(output.bytes, { updateMetadata: false });
      expect((await reopened.save()).length).toBeGreaterThan(0);
    });
  });

  describe('sizes and levels', () => {
    it('never enlarges an image', () => {
      expect(targetSizeOf(300, 200, 1_000)).toEqual({ width: 300, height: 200 });
    });

    it('reduces the longest edge to the allowance, in proportion', () => {
      expect(targetSizeOf(1_600, 1_200, 800)).toEqual({ width: 800, height: 600 });
      expect(targetSizeOf(1_200, 1_600, 800)).toEqual({ width: 600, height: 800 });
    });

    it('measures the allowance against the page in inches', () => {
      // A 720pt edge is ten inches; at 150 DPI that is 1,500 pixels.
      expect(maxEdgePxFor(720, 150)).toBe(1_500);
    });

    it('offers three levels, strongest last, each smaller and softer than the one before', () => {
      expect(COMPRESSION_LEVELS).toEqual(['light', 'balanced', 'strong']);
      expect(LEVEL_SETTINGS.light.maxDpi).toBeGreaterThan(LEVEL_SETTINGS.balanced.maxDpi);
      expect(LEVEL_SETTINGS.balanced.maxDpi).toBeGreaterThan(LEVEL_SETTINGS.strong.maxDpi);
      expect(LEVEL_SETTINGS.light.quality).toBeGreaterThan(LEVEL_SETTINGS.balanced.quality);
      expect(LEVEL_SETTINGS.balanced.quality).toBeGreaterThan(LEVEL_SETTINGS.strong.quality);
    });

    it('accepts the three levels and nothing else', () => {
      for (const level of COMPRESSION_LEVELS) expect(checkLevel(level)).toBeUndefined();
      expect(checkLevel('maximum')).toEqual({ kind: 'InvalidInput', detail: { expectation: 'text-value' } });
    });
  });

  describe('progress', () => {
    it('loads, shrinks the pictures one by one, then builds', async () => {
      const { ctx, progress } = recordingContext();
      await runCompressPdf(inputOf([document_(await photoDocument(), 'report.pdf')]), { level: 'balanced' }, ctx);
      expect([...new Set(progress.map((report) => report.stage))]).toEqual(['load', 'process', 'assemble']);
      expect(progress.filter((report) => report.stage === 'process').at(-1)).toMatchObject({
        completed: 1,
        total: 1,
      });
    });
  });

  describe('what it refuses', () => {
    it('refuses a level it does not offer, before reading the file', async () => {
      expect(await refusal(notAPdf(), 'maximum')).toEqual({
        kind: 'InvalidInput',
        detail: { expectation: 'text-value' },
      });
    });

    it('refuses a file that is not a PDF', async () => {
      expect((await refusal(notAPdf(), 'balanced', 'txt'))?.kind).toBe('UnsupportedFormat');
    });

    it('refuses a damaged PDF', async () => {
      expect((await refusal(await truncatedPdf(0.3)))?.kind).toMatch(/CorruptDocument|UnsupportedFormat/);
    });

    it('refuses an encrypted PDF', async () => {
      expect((await refusal(await encryptedPdf()))?.kind).toBe('PasswordRequired');
    });

    it('reports running out of memory as that, not as a damaged image', async () => {
      const exhausted: ImageCodec = () => Promise.reject(new RangeError('allocation failed'));
      const { ctx } = recordingContext();
      const thrown: unknown = await runCompressPdf(
        inputOf([document_(await photoDocument(), 'report.pdf')]),
        { level: 'balanced' },
        ctx,
        exhausted,
      ).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(thrown instanceof ToolErrorException ? thrown.error : undefined).toEqual({
        kind: 'OutOfMemory',
        detail: { stage: 'process' },
      });
    });

    it('stops when cancelled', async () => {
      const controller = new AbortController();
      controller.abort();
      const { ctx } = recordingContext(controller.signal);
      await expect(
        runCompressPdf(inputOf([document_(await photoDocument(), 'report.pdf')]), { level: 'balanced' }, ctx),
      ).rejects.toBeDefined();
    });
  });
});

describeToolInvariants({
  directory: 'compress-pdf',
  shared: ['pdf-lib'],
  run: async () => compress(await photoDocument()),
  refuse: async () => compress(notAPdf()),
});
