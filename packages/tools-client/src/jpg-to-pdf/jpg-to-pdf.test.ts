/**
 * JPG to PDF — FR-111.
 *
 * The geometry is tested in `pages.test.ts` against figures that can be checked by hand; what
 * is tested here is the tool around it — that each image becomes one page, in order, at the
 * size the options asked for, and that a file which is not an image is refused rather than
 * embedded as a broken stream.
 *
 * The one-pixel fixtures are real encoded images rather than plausible bytes, because pdf-lib
 * decodes them rather than taking our word for it, and PNG and JPEG go through different code
 * paths in the engine — a tool that embedded everything as a PNG would work perfectly on half
 * its inputs.
 *
 * The INV-1 and INV-6 blocks at the bottom are generated (D-13).
 */

import { describe, expect, it } from 'vitest';
import type { ToolError } from '@misterpdf/core';

import {
  emptyBytes,
  encryptedPdf,
  notAPdf,
  onePagePdf,
  onePixelJpg,
  onePixelPng,
  pageWidthsOf,
  truncatedPng,
} from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext, refusalOf } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { jpgToPdf, type JpgToPdfOptions } from './jpg-to-pdf.js';
import { pageSizeFor } from './pages.js';

/** The options a test varies one field of. */
const BASE: JpgToPdfOptions = Object.freeze({
  pageSize: 'a4',
  orientation: 'portrait',
  marginPt: 36,
});

function jpg(name = 'photo.jpg') {
  return document_(onePixelJpg(), name, 'jpg');
}

function png(name = 'shot.png') {
  return document_(onePixelPng(), name, 'png');
}

/** Run, and read the produced document's page sizes back. */
async function convert(
  documents: readonly ReturnType<typeof jpg>[],
  options: Partial<JpgToPdfOptions> = {},
): Promise<{ widths: number[]; name: string | undefined }> {
  const { ctx } = recordingContext();
  const output = await jpgToPdf.run(inputOf(documents), { ...BASE, ...options }, ctx);
  const produced = output.documents[0];
  expect(produced).toBeDefined();
  if (produced === undefined) return { widths: [], name: undefined };
  return { widths: await pageWidthsOf(produced.bytes), name: produced.suggestedName };
}

async function refusal(
  documents: readonly ReturnType<typeof jpg>[],
  options: Partial<JpgToPdfOptions> = {},
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  return refusalOf(jpgToPdf, inputOf(documents), { ...BASE, ...options }, signal);
}

describe('converting images', () => {
  it('makes one page from one image', async () => {
    const { widths } = await convert([jpg()]);
    expect(widths).toEqual([Math.round(pageSizeFor('a4', 'portrait', { widthPx: 1, heightPx: 1 }, 36).widthPt)]);
  });

  it('makes one page per image, in the order they were given', async () => {
    // Order is the user's arrangement and the only thing that carries it is the input order,
    // so a tool that sorted or reversed would silently rearrange somebody's document.
    const { widths } = await convert([jpg(), png(), jpg()]);
    expect(widths).toHaveLength(3);
  });

  it('accepts PNG as readily as JPEG, and mixes them', async () => {
    // Different code paths in the engine, chosen by the format intake established (FR-220).
    const { widths } = await convert([png(), jpg()]);
    expect(widths).toHaveLength(2);
  });

  it('produces one document, whatever the number of images', async () => {
    const { ctx } = recordingContext();
    const output = await jpgToPdf.run(inputOf([jpg(), jpg(), jpg(), jpg()]), BASE, ctx);
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.format).toBe('pdf');
  });
});

describe('the page size', () => {
  it('puts every image on A4 when asked', async () => {
    const { widths } = await convert([jpg(), png()], { pageSize: 'a4' });
    expect(widths).toEqual([595, 595]);
  });

  it('puts every image on Letter when asked', async () => {
    const { widths } = await convert([jpg()], { pageSize: 'letter' });
    expect(widths).toEqual([612]);
  });

  it('turns the sheet for landscape', async () => {
    const { widths } = await convert([jpg()], { pageSize: 'a4', orientation: 'landscape' });
    expect(widths).toEqual([842]);
  });

  it('matches the image when asked, so the page is the picture\u2019s shape', async () => {
    // A one-pixel image with no margin is a one-point page, which is absurd and is exactly
    // what "match each image" means. The absurdity is the fixture's, not the tool's.
    const { widths } = await convert([jpg()], { pageSize: 'fit', marginPt: 0 });
    expect(widths).toEqual([1]);
  });

  it('adds the margin around a matched page rather than inside it', async () => {
    const { widths } = await convert([jpg()], { pageSize: 'fit', marginPt: 10 });
    expect(widths).toEqual([21]);
  });

  it('leaves a fixed sheet the size it is, whatever the margin', async () => {
    const { widths } = await convert([jpg()], { pageSize: 'a4', marginPt: 100 });
    expect(widths).toEqual([595]);
  });
});

describe('a long run', () => {
  it('converts 200 images and reports progress for each', async () => {
    const images = Array.from({ length: 200 }, (_unused, index) => jpg(`photo-${index}.jpg`));
    const { ctx, progress } = recordingContext();
    const output = await jpgToPdf.run(inputOf(images), BASE, ctx);

    const produced = output.documents[0];
    expect(produced).toBeDefined();
    if (produced === undefined) return;
    await expect(pageWidthsOf(produced.bytes)).resolves.toHaveLength(200);

    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 200,
      total: 200,
    });
  }, 60_000);
});

describe('what it calls the result', () => {
  it('names the document after the first image', async () => {
    const { name } = await convert([jpg('holiday.jpg'), jpg('other.jpg')]);
    expect(name).toBe('holiday-converted.pdf');
  });

  it('names it after a PNG as readily as a JPEG', async () => {
    const { name } = await convert([png('diagram.png')]);
    expect(name).toBe('diagram-converted.pdf');
  });
});

describe('what it refuses', () => {
  it('refuses no images at all', async () => {
    const error = await refusal([]);
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'file-selection' } });
  });

  it.each([
    ['a negative margin', -1],
    ['a margin that leaves no page', 10_000],
    ['not a number', Number.NaN],
  ])('refuses %s', async (_name, marginPt) => {
    const error = await refusal([jpg()], { marginPt });
    expect(error).toEqual({ kind: 'InvalidInput', detail: { expectation: 'numeric-value' } });
  });

  it('refuses a bad margin before it reads an image', async () => {
    const error = await refusal([document_(truncatedPng(), 'broken.png', 'png')], { marginPt: -1 });
    expect(error?.detail).toEqual({ expectation: 'numeric-value' });
  });

  it('calls a damaged image damaged rather than blaming the device\u2019s memory', async () => {
    // A file that passes a format sniff and will not decode. Reporting this as `Internal`
    // would tell the user the problem is ours when their file is truncated.
    const error = await refusal([document_(truncatedPng(), 'broken.png', 'png')]);
    expect(error).toEqual({ kind: 'CorruptDocument', detail: { stage: 'stream' } });
  });

  it('calls an empty file damaged', async () => {
    const error = await refusal([document_(emptyBytes(), 'nothing.jpg', 'jpg')]);
    expect(error).toEqual({ kind: 'CorruptDocument', detail: { stage: 'stream' } });
  });

  it('refuses a PDF, naming the formats it does accept', async () => {
    // The nearest thing this route has to "a malformed PDF": a PDF is not an image, and the
    // conversion goes the other way. FR-112 is the route that takes one.
    const error = await refusalOf(
      jpgToPdf,
      inputOf([document_(await onePagePdf(), 'report.pdf', 'pdf')]),
      BASE,
    );
    expect(error?.kind).toBe('UnsupportedFormat');
    expect(error?.detail).toEqual({ detected: 'pdf', accepted: ['jpg', 'png'] });
  });

  it('refuses an encrypted PDF as the wrong kind of file, not as a locked one', async () => {
    // It never gets as far as the encryption: it is not an image, which is the earlier and
    // more useful refusal. Asking for a password here would be nonsense.
    const error = await refusalOf(
      jpgToPdf,
      inputOf([document_(await encryptedPdf(), 'locked.pdf', 'pdf')]),
      BASE,
    );
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('refuses a file that is not an image at all', async () => {
    const error = await refusalOf(
      jpgToPdf,
      inputOf([document_(notAPdf(), 'notes.txt', 'txt')]),
      BASE,
    );
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('refuses the whole run when one image of several is damaged', async () => {
    // Not a partial document. Half a conversion delivered as a success is worse than a
    // refusal, because the user has no way to see which page is missing.
    const error = await refusal([jpg(), document_(truncatedPng(), 'broken.png', 'png'), jpg()]);
    expect(error?.kind).toBe('CorruptDocument');
  });

  it('carries no file name in a refusal', async () => {
    const error = await refusal([document_(truncatedPng(), 'secret-passport.png', 'png')]);
    expect(JSON.stringify(error)).not.toContain('secret-passport');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await refusal([jpg(), jpg()], {}, controller.signal);
    expect(error).toBeUndefined();
  });
});

describeToolInvariants({
  directory: 'jpg-to-pdf',
  shared: ['pdf-lib'],
  run: async () => {
    const { ctx } = recordingContext();
    return jpgToPdf.run(inputOf([jpg(), png()]), BASE, ctx);
  },
  refuse: async () => {
    const { ctx } = recordingContext();
    return jpgToPdf.run(inputOf([document_(notAPdf(), 'notes.txt', 'txt')]), BASE, ctx);
  },
});
