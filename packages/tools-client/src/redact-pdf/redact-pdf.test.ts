/**
 * Redact PDF — FR-122. Safety-critical.
 *
 * ## The acceptance criterion
 *
 * The first block. Every test in it runs the real tool — pdf.js rendering, the real drawer, the
 * real encoder, pdf-lib rebuilding and saving — over a canvas installed from `@napi-rs/canvas`,
 * and then searches the file it wrote for the redacted string three ways (`testing/extraction.ts`):
 * pdf.js text extraction, every string object in the file, and every stream decompressed. The
 * only passing answer is that none of them finds it.
 *
 * Nothing in that block uses a stand-in. A stubbed drawer would make the criterion a statement
 * about the stub, and the criterion is about what a person receiving the redacted file can get
 * out of it.
 *
 * ## The rest
 *
 * Where the secret hides beyond page text (an OCR layer, a form value, a comment, tagged text),
 * what is kept (pages nobody marked, the document's metadata), the picture itself (black where
 * it was marked, ink where it was not), and every refusal.
 *
 * > FR-122, FR-800, INV-1, INV-6, HW-02
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef } from 'pdf-lib';

import { ToolErrorException, type ToolError, type ToolOutput } from '@misterpdf/core';

import { xfaOnlyForm } from '../acroform/fixtures.js';
import { encryptedPdf, notAPdf, onePagePdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { installNodeCanvas, pixelOf, imageSizeOf } from '../testing/canvas.js';
import { pageOperatorsOf } from '../testing/content.js';
import { extractedTextOf, whereFound } from '../testing/extraction.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import {
  KEPT,
  SECRET,
  imageOnlyPage,
  pageWithHiddenCopies,
  rotatedStatement,
  scannedPage,
  secretsAcrossPages,
  statement,
  twoSecretsOnOnePage,
  type Fixture,
} from './fixtures.js';
import { redactPdf, runRedactPdf, type RedactPdfOptions, type RedactionRegion } from './redact-pdf.js';

beforeEach(() => {
  installNodeCanvas();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

/** Room for anything these tests render, unless a test is about the ceiling. */
const ROOMY = 400 * 1_000_000; // config-exempt: a test ceiling, not a product limit

function optionsFor(fixture: Fixture, patch: Partial<RedactPdfOptions> = {}): RedactPdfOptions {
  return { regions: fixture.boxes, maxOutputBytes: ROOMY, ...patch };
}

async function redact(bytes: Uint8Array, options: RedactPdfOptions, name = 'statement.pdf'): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return runRedactPdf(inputOf([document_(bytes, name)]), options, ctx);
}

async function redactedBytes(fixture: Fixture): Promise<Uint8Array> {
  const output = await redact(fixture.bytes, optionsFor(fixture));
  const only = output.documents[0];
  if (only === undefined) return expect.unreachable('redact produced no document');
  return only.bytes;
}

async function refusal(
  bytes: Uint8Array,
  regions: readonly RedactionRegion[],
  format: 'pdf' | 'txt' = 'pdf',
  maxOutputBytes = ROOMY,
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext();
  const thrown: unknown = await runRedactPdf(
    inputOf([document_(bytes, 'statement.pdf', format)]),
    { regions, maxOutputBytes },
    ctx,
  ).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

/** The picture a redacted page was rebuilt around. */
async function pictureOn(bytes: Uint8Array, pageIndex: number): Promise<Uint8Array> {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const resources = document.getPage(pageIndex).node.Resources();
  const xobjects = resources?.lookup(PDFName.of('XObject'));
  if (!(xobjects instanceof PDFDict)) return expect.unreachable('no XObject resources');
  const [ref] = xobjects.values();
  const stream = ref instanceof PDFRef ? document.context.lookup(ref) : undefined;
  if (!(stream instanceof PDFRawStream)) return expect.unreachable('no picture stream');
  return stream.contents;
}

/** The centre of a fractional box, in the pixels of an image of `size`. */
function centreOf(region: RedactionRegion, size: { width: number; height: number }): [number, number] {
  const { box } = region;
  return [
    Math.floor((box.leftFraction + box.widthFraction / 2) * size.width),
    Math.floor((1 - box.bottomFraction - box.heightFraction / 2) * size.height),
  ];
}

const DARK = 40;

function isBlack([r, g, b]: readonly [number, number, number]): boolean {
  return r < DARK && g < DARK && b < DARK;
}

describe('redactPdf', () => {
  it('is the tool the registry names', () => {
    expect(redactPdf.id).toBe('redact-pdf');
  });

  describe('acceptance: the redacted text cannot be extracted from the output', () => {
    it('is extractable from the input, which is what makes the test mean anything', async () => {
      const fixture = await statement();
      expect(await whereFound(fixture.bytes, SECRET.account)).not.toEqual([]);
      expect((await extractedTextOf(fixture.bytes)).join(' ')).toContain(SECRET.account);
    });

    it('is not found by text extraction, in any string, or in any stream of the output', async () => {
      const output = await redactedBytes(await statement());
      expect(await whereFound(output, SECRET.account)).toEqual([]);
    });

    it('removes both of two regions on one page', async () => {
      const fixture = await twoSecretsOnOnePage();
      const output = await redactedBytes(fixture);
      expect(await whereFound(output, SECRET.account)).toEqual([]);
      expect(await whereFound(output, SECRET.second)).toEqual([]);
    });

    it('removes regions on several pages and leaves the page between them alone', async () => {
      const fixture = await secretsAcrossPages();
      const output = await redactedBytes(fixture);
      expect(await whereFound(output, SECRET.account)).toEqual([]);
      expect(await whereFound(output, SECRET.laterPage)).toEqual([]);

      const text = await extractedTextOf(output);
      expect(text[1]).toContain(KEPT.untouchedPage);
    });

    it('removes an invisible OCR layer over a scanned page', async () => {
      const fixture = await scannedPage();
      // Invisible on the page and still extractable from the input: the case people miss.
      expect((await extractedTextOf(fixture.bytes)).join(' ')).toContain(SECRET.ocr);

      const output = await redactedBytes(fixture);
      expect(await whereFound(output, SECRET.ocr)).toEqual([]);
    });

    it('removes a form value, a comment and tagged text inside the region', async () => {
      const fixture = await pageWithHiddenCopies();
      for (const secret of [SECRET.field, SECRET.comment, SECRET.actualText]) {
        expect(await whereFound(fixture.bytes, secret), secret).not.toEqual([]);
      }
      const output = await redactedBytes(fixture);
      for (const secret of [SECRET.field, SECRET.comment, SECRET.actualText]) {
        expect(await whereFound(output, secret), secret).toEqual([]);
      }
    });

    it('removes the text on a rotated page', async () => {
      const output = await redactedBytes(await rotatedStatement());
      expect(await whereFound(output, SECRET.account)).toEqual([]);
    });
  });

  describe('a scanned, image-only page', () => {
    it("drops the original scan from the file, not only from the page's content", async () => {
      const fixture = await imageOnlyPage();
      const output = await redactedBytes(fixture);
      // A run of the scan's own bytes, from the middle of its compressed data. Written raw if
      // the original image object survived anywhere in the file.
      const middle = Math.floor(fixture.scan.length / 2);
      const run = Buffer.from(fixture.scan.subarray(middle, middle + 64));
      expect(Buffer.from(output).includes(run)).toBe(false);
    });

    it('paints the marked region black in the picture that replaces it', async () => {
      const fixture = await imageOnlyPage();
      const output = await redactedBytes(fixture);
      const picture = await pictureOn(output, 0);
      const size = await imageSizeOf(picture);
      const [region] = fixture.boxes;
      if (region === undefined) return expect.unreachable('fixture has no region');
      const [x, y] = centreOf(region, size);
      expect(isBlack(await pixelOf(picture, x, y))).toBe(true);
    });

    it('keeps the scan outside the region', async () => {
      const fixture = await imageOnlyPage();
      const picture = await pictureOn(await redactedBytes(fixture), 0);
      // The top-right corner of the scan is noise, nowhere near the region.
      expect(isBlack(await pixelOf(picture, (await imageSizeOf(picture)).width - 5, 5))).toBe(false);
    });
  });

  describe('the picture', () => {
    it('is black at the centre of every region on the page', async () => {
      const fixture = await twoSecretsOnOnePage();
      const picture = await pictureOn(await redactedBytes(fixture), 0);
      const size = await imageSizeOf(picture);
      for (const region of fixture.boxes) {
        const [x, y] = centreOf(region, size);
        expect(isBlack(await pixelOf(picture, x, y))).toBe(true);
      }
    });

    it('still shows the rest of the page', async () => {
      // The "Between the two" line sits outside both regions, at y=150 of 300 and x from 30.
      const fixture = await twoSecretsOnOnePage();
      const picture = await pictureOn(await redactedBytes(fixture), 0);
      const size = await imageSizeOf(picture);
      let dark = 0;
      const row = Math.floor((1 - 154 / 300) * size.height);
      for (let x = Math.floor((30 / 400) * size.width); x < Math.floor((120 / 400) * size.width); x += 2) {
        if (isBlack(await pixelOf(picture, x, row))) dark += 1;
      }
      expect(dark).toBeGreaterThan(0);
    });

    it('is the size of the page as it was shown, at the redaction resolution', async () => {
      const picture = await pictureOn(await redactedBytes(await statement()), 0);
      // 400 x 300 points at 200 DPI.
      expect(await imageSizeOf(picture)).toEqual({ width: 1111, height: 833 });
    });
  });

  describe('the rebuilt page', () => {
    it('has the picture as its only content', async () => {
      const [content] = await pageOperatorsOf(await redactedBytes(await statement()));
      // Save the state, scale the unit square to the page, draw the picture, restore. No text
      // operator, no other object: nothing else is drawn because nothing else is there.
      expect(content?.trim().split('\n')).toEqual(['q', '400 0 0 300 0 0 cm', '/Redacted Do', 'Q']);
    });

    it('keeps the size it was shown at, and turns a rotated page upright', async () => {
      const output = await redactedBytes(await rotatedStatement());
      const page = (await PDFDocument.load(output, { updateMetadata: false })).getPage(0);
      expect(page.getRotation().angle).toBe(0);
      const { width, height } = page.getSize();
      // Shown a quarter turn round, the 400x300 page was 300 wide and 400 tall.
      expect(Math.round(width)).toBe(300);
      expect(Math.round(height)).toBe(400);
    });

    it('carries no annotations', async () => {
      const output = await redactedBytes(await pageWithHiddenCopies());
      const page = (await PDFDocument.load(output, { updateMetadata: false })).getPage(0);
      expect(page.node.Annots()).toBeUndefined();
    });
  });

  describe('what it keeps', () => {
    it("leaves a page nobody marked exactly as it was drawn", async () => {
      const fixture = await secretsAcrossPages();
      const before = await pageOperatorsOf(fixture.bytes);
      const after = await pageOperatorsOf(await redactedBytes(fixture));
      expect(after[1]).toEqual(before[1]);
    });

    it("keeps a form field that is on a page nobody redacted, with its value", async () => {
      const output = await redactedBytes(await pageWithHiddenCopies());
      const form = (await PDFDocument.load(output, { updateMetadata: false })).getForm();
      expect(form.getFields().map((field) => field.getName())).toEqual(['reference']);
      expect(form.getTextField('reference').getText()).toBe('reference that stays');
    });

    it("keeps the document's own metadata (FR-800)", async () => {
      const output = await redactedBytes(await statement());
      const document = await PDFDocument.load(output, { updateMetadata: false });
      expect(document.getTitle()).toBe('statement for the test suite');
    });

    it('keeps the page count', async () => {
      const output = await redactedBytes(await secretsAcrossPages());
      expect((await PDFDocument.load(output, { updateMetadata: false })).getPageCount()).toBe(3);
    });

    it('names the output after the input', async () => {
      const fixture = await statement();
      const output = await redact(fixture.bytes, optionsFor(fixture), 'march.pdf');
      expect(output.documents.map((document) => document.suggestedName)).toEqual(['march-redacted.pdf']);
    });
  });

  describe('progress', () => {
    it('loads, removes, then builds', async () => {
      const fixture = await statement();
      const { ctx, progress } = recordingContext();
      await runRedactPdf(inputOf([document_(fixture.bytes, 'statement.pdf')]), optionsFor(fixture), ctx);
      const stages = [...new Set(progress.map((report) => report.stage))];
      expect(stages).toEqual(['load', 'process', 'assemble']);
    });
  });

  describe('what it refuses', () => {
    const anywhere: RedactionRegion = {
      pageIndex: 0,
      box: { leftFraction: 0.1, bottomFraction: 0.1, widthFraction: 0.2, heightFraction: 0.2 },
    };

    it('refuses to run with nothing marked', async () => {
      expect(await refusal(await onePagePdf(), [])).toEqual({
        kind: 'InvalidInput',
        detail: { expectation: 'position' },
      });
    });

    it('refuses a region on a page the document has not got', async () => {
      expect((await refusal(await onePagePdf(), [{ ...anywhere, pageIndex: 1 }]))?.detail).toEqual({
        expectation: 'page-selection',
      });
      expect((await refusal(await onePagePdf(), [{ ...anywhere, pageIndex: -1 }]))?.detail).toEqual({
        expectation: 'page-selection',
      });
    });

    it.each([
      ['off the right edge', { leftFraction: 0.9, bottomFraction: 0, widthFraction: 0.2, heightFraction: 0.1 }],
      ['empty', { leftFraction: 0.1, bottomFraction: 0.1, widthFraction: 0, heightFraction: 0.1 }],
      ['negative', { leftFraction: -0.1, bottomFraction: 0.1, widthFraction: 0.2, heightFraction: 0.1 }],
      ['not a number', { leftFraction: Number.NaN, bottomFraction: 0.1, widthFraction: 0.2, heightFraction: 0.1 }],
    ])('refuses a region that is %s, rather than redacting something else', async (_name, box) => {
      expect((await refusal(await onePagePdf(), [{ pageIndex: 0, box }]))?.detail).toEqual({
        expectation: 'position',
      });
    });

    it('refuses a file that is not a PDF', async () => {
      expect((await refusal(notAPdf(), [anywhere], 'txt'))?.kind).toBe('UnsupportedFormat');
    });

    it('refuses a damaged PDF', async () => {
      expect((await refusal(await truncatedPdf(0.3), [anywhere]))?.kind).toMatch(/CorruptDocument|UnsupportedFormat/);
    });

    it('refuses an encrypted PDF', async () => {
      expect((await refusal(await encryptedPdf(), [anywhere]))?.kind).toBe('PasswordRequired');
    });

    it('refuses a pure XFA form, whose real content is not on its pages', async () => {
      expect(await refusal(await xfaOnlyForm(), [anywhere])).toEqual({
        kind: 'UnsupportedFormat',
        detail: { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' },
      });
    });

    it('refuses a run whose rendered pages would not fit in memory', async () => {
      expect((await refusal(await onePagePdf(), [anywhere], 'pdf', 1_000))?.kind).toBe('OutOfMemory');
    });

    it('stops when cancelled', async () => {
      const fixture = await statement();
      const controller = new AbortController();
      controller.abort();
      const { ctx } = recordingContext(controller.signal);
      await expect(
        runRedactPdf(inputOf([document_(fixture.bytes, 'statement.pdf')]), optionsFor(fixture), ctx),
      ).rejects.toBeDefined();
    });
  });
});

describeToolInvariants({
  directory: 'redact-pdf',
  shared: ['acroform', 'pdf-lib', 'raster'],
  run: async () => {
    const fixture = await statement();
    return redact(fixture.bytes, optionsFor(fixture));
  },
  refuse: async () => redact(notAPdf(), { regions: [], maxOutputBytes: ROOMY }),
});
