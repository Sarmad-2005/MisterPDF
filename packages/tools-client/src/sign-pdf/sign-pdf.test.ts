/**
 * Sign PDF — FR-118.
 *
 * The cases Batch E names — the happy path, a malformed PDF, an encrypted PDF, a PDF with no form
 * fields, an XFA form that must fail with `UnsupportedFormat` rather than produce nothing, and a
 * form with every supported field type — and then what is particular to a signature: the three
 * ways of making one, the two ways of placing one, and the form it is placed into being left a
 * form.
 *
 * Where a signature went is read back out of the page's content stream: the matrix the page sets
 * before drawing the image is the only record of where it is, and a test that checked only that
 * *something* was drawn would pass a signature drawn off the edge of the paper.
 */

import { describe, expect, it } from 'vitest';
import { PDFName, PDFDict } from 'pdf-lib';
import {
  anchoredOrigin,
  asFileContent,
  ToolErrorException,
  type FormatId,
  type OverlayPlacement,
  type ToolError,
  type ToolOutput,
} from '@misterpdf/core';

import { hasXfa } from '../acroform/fields.js';
import {
  everyFieldDocument,
  everyFieldForm,
  hybridForm,
  SIGNATURE_RECT,
  xfaOnlyForm,
} from '../acroform/fixtures.js';
import { readDocumentForm } from '../acroform/read.js';
import { loadDocument } from '../pdf-lib/document.js';
import {
  encryptedPdf,
  headerOnly,
  notAPdf,
  numberedPdf,
  onePagePdf,
  onePixelJpg,
  onePixelPng,
  truncatedPdf,
  truncatedPng,
} from '../pdf-lib/fixtures.js';
import { pageOperatorsOf, pageTextsOf } from '../testing/content.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';

import { signPdf, type SignPdfOptions } from './sign-pdf.js';

/** Bottom right, a little in from the corner: where a signature usually goes. */
const PLACEMENT: OverlayPlacement = Object.freeze({
  anchor: 'bottom-right',
  offsetXPt: -40,
  offsetYPt: 60,
  opacity: 1,
  rotationDegrees: 0,
  scale: 0.25,
});

const DRAWN: SignPdfOptions = {
  content: { kind: 'image' },
  target: { kind: 'page', pageIndex: 0, placement: PLACEMENT },
};

const TYPED: SignPdfOptions = {
  content: { kind: 'text', text: 'Ayesha Khan', fontSizePt: 28 },
  target: { kind: 'page', pageIndex: 0, placement: { ...PLACEMENT, scale: 1 } },
};

const INTO_FIELD = { kind: 'field', fieldName: 'signature' } as const;

/** The PDF, and the signature image where there is one. */
function inputs(
  pdf: Uint8Array,
  image?: { readonly bytes: Uint8Array; readonly format: FormatId },
): ReturnType<typeof inputOf> {
  return inputOf(
    image === undefined
      ? [document_(pdf, 'contract.pdf')]
      : [document_(pdf, 'contract.pdf'), document_(image.bytes, `signature.${image.format}`, image.format)],
  );
}

const PNG = (): { readonly bytes: Uint8Array; readonly format: FormatId } => ({
  bytes: onePixelPng(),
  format: 'png',
});

async function sign(
  pdf: Uint8Array,
  options: SignPdfOptions,
  image: { readonly bytes: Uint8Array; readonly format: FormatId } | undefined = options.content
    .kind === 'image'
    ? PNG()
    : undefined,
): Promise<ToolOutput> {
  return signPdf.run(inputs(pdf, image), options, recordingContext().ctx);
}

async function refusal(
  pdf: Uint8Array,
  options: SignPdfOptions = DRAWN,
  image?: { readonly bytes: Uint8Array; readonly format: FormatId },
): Promise<ToolError | undefined> {
  const thrown = await signPdf
    .run(
      inputs(pdf, image ?? (options.content.kind === 'image' ? PNG() : undefined)),
      options,
      recordingContext().ctx,
    )
    .then(
      () => undefined,
      (error: unknown) => error,
    );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

function bytesOf(output: ToolOutput): Uint8Array {
  const bytes = output.documents[0]?.bytes;
  if (bytes === undefined) return expect.unreachable('the tool produced no document');
  return bytes;
}

/** Where each image on a page was drawn: the translation and the size the page set before it. */
function imageDraws(
  operators: string,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] {
  const draws = operators.matchAll(
    /1 0 0 1 (\S+) (\S+) cm\s+\S+ \S+ \S+ \S+ 0 0 cm\s+(\S+) 0 0 (\S+) 0 0 cm\s+1 \S+ \S+ 1 0 0 cm\s+\/\S+ Do/gu,
  );
  return [...draws].map(([, x = '', y = '', width = '', height = '']) => ({
    x: Number(x),
    y: Number(y),
    width: Number(width),
    height: Number(height),
  }));
}

describe('signing a page', () => {
  it('draws a drawn signature on the page chosen, and on no other', async () => {
    const operators = await pageOperatorsOf(
      bytesOf(await sign(await numberedPdf(3), { ...DRAWN, target: { kind: 'page', pageIndex: 2, placement: PLACEMENT } })),
    );
    expect(operators.map((page) => imageDraws(page).length)).toEqual([0, 0, 1]);
  });

  it('puts it where the placement says, by the same geometry the preview uses', async () => {
    // A one-pixel image on a 300 by 200 page: "as large as fits" is 200pt square, and a quarter
    // of it anchored bottom right, then moved.
    const [page] = await pageOperatorsOf(bytesOf(await sign(await onePagePdf(300), DRAWN)));
    const [draw] = imageDraws(page ?? '');
    const box = { x: 0, y: 0, width: 300, height: 200 };
    const expected = anchoredOrigin(PLACEMENT, box, { widthPt: 200, heightPt: 200 });

    expect(draw?.width).toBeCloseTo(50);
    expect(draw?.height).toBeCloseTo(50);
    expect(draw?.x).toBeCloseTo(expected.x);
    expect(draw?.y).toBeCloseTo(expected.y);
  });

  it('draws an uploaded JPEG as it draws a PNG', async () => {
    const [page] = await pageOperatorsOf(
      bytesOf(await sign(await onePagePdf(), DRAWN, { bytes: onePixelJpg(), format: 'jpg' })),
    );
    expect(imageDraws(page ?? '')).toHaveLength(1);
  });

  it('sets a typed signature in Times Italic, on the page chosen', async () => {
    const output = bytesOf(await sign(await numberedPdf(2), TYPED));
    expect(await pageTextsOf(output)).toEqual([['Ayesha Khan'], []]);

    const document = await loadDocument(asFileContent(output), recordingContext().ctx);
    const fonts = document.getPage(0).node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    const faces = fonts?.values().map((ref) => document.context.lookup(ref, PDFDict).get(PDFName.of('BaseFont'))?.toString());
    expect(faces).toContain('/Times-Italic');
  });

  it('signs a PDF with no form fields, which is most of them', async () => {
    const [page] = await pageOperatorsOf(bytesOf(await sign(await onePagePdf(), DRAWN)));
    expect(imageDraws(page ?? '')).toHaveLength(1);
  });

  it('names the output after the input', async () => {
    const output = await sign(await onePagePdf(), DRAWN);
    expect(output.documents[0]?.suggestedName).toBe('contract-signed.pdf');
  });

  it('reports progress through the run', async () => {
    const { ctx, progress } = recordingContext();
    await signPdf.run(inputs(await onePagePdf(), PNG()), DRAWN, ctx);
    expect(progress.map((report) => report.stage)).toEqual(['load', 'process', 'assemble']);
  });
});

describe('signing into a signature box', () => {
  it('fits a drawn signature inside the box, centred, on the box\u2019s page', async () => {
    const operators = await pageOperatorsOf(
      bytesOf(await sign(await everyFieldForm(), { content: { kind: 'image' }, target: INTO_FIELD })),
    );
    expect(imageDraws(operators[0] ?? '')).toEqual([]);
    const [draw] = imageDraws(operators[1] ?? '');
    if (draw === undefined) return expect.unreachable('no signature drawn on the box\u2019s page');

    const { x, y, width, height } = SIGNATURE_RECT;
    // A square image in a 200 by 50 box: as tall as 90% of the box allows, and centred.
    expect(draw.height).toBeCloseTo(height * 0.9);
    expect(draw.width).toBeCloseTo(height * 0.9);
    expect(draw.x + draw.width / 2).toBeCloseTo(x + width / 2);
    expect(draw.y + draw.height / 2).toBeCloseTo(y + height / 2);
  });

  it('sets a typed signature no larger than asked, and small enough to fit', async () => {
    const options: SignPdfOptions = {
      content: { kind: 'text', text: 'ayesha khan of lahore, punjab', fontSizePt: 72 },
      target: INTO_FIELD,
    };
    const document = await loadDocument(
      asFileContent(bytesOf(await sign(await everyFieldForm(), options))),
      recordingContext().ctx,
    );
    const operators = (await pageOperatorsOf(await document.save()))[1] ?? '';
    const size = Number(/\/\S+ (\S+) Tf/u.exec(operators)?.[1]);
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(72);
    expect(await pageTextsOf(await document.save())).toEqual([[], ['ayesha khan of lahore, punjab']]);
  });

  it('leaves the form a form, and the box unsigned in the digital sense', async () => {
    const output = bytesOf(await sign(await everyFieldForm(), { content: { kind: 'image' }, target: INTO_FIELD }));
    const inventory = await readDocumentForm(output);
    expect(inventory.fields).toHaveLength(12);
    expect(inventory.fields.find((field) => field.name === 'signature')).toMatchObject({
      kind: 'signature',
      signed: false,
    });
  });

  it('keeps the values a filled form already holds', async () => {
    const document = await everyFieldDocument();
    document.getForm().getTextField('applicant.name').setText('Ayesha Khan');
    const output = bytesOf(await sign(await document.save(), { content: { kind: 'image' }, target: INTO_FIELD }));
    const inventory = await readDocumentForm(output);
    expect(inventory.fields.find((field) => field.name === 'applicant.name')).toMatchObject({
      value: 'Ayesha Khan',
    });
  });

  it('refuses a box the document does not have', async () => {
    expect(
      await refusal(await onePagePdf(), { content: { kind: 'image' }, target: INTO_FIELD }),
    ).toEqual({ kind: 'InvalidInput', detail: { expectation: 'position' } });
    // A field of another kind is not a signature box either.
    expect(
      await refusal(await everyFieldForm(), {
        content: { kind: 'image' },
        target: { kind: 'field', fieldName: 'notes' },
      }),
    ).toEqual({ kind: 'InvalidInput', detail: { expectation: 'position' } });
  });
});

describe('XFA', () => {
  it('refuses a pure XFA form with UnsupportedFormat, rather than drawing where nobody will see it', async () => {
    expect(await refusal(await xfaOnlyForm())).toEqual({
      kind: 'UnsupportedFormat',
      detail: { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' },
    });
  });

  it('signs a hybrid form and leaves its XFA where it was', async () => {
    // `getForm()` would delete it. Signing one box must not quietly remove the form data the rest
    // of the document depends on.
    for (const options of [DRAWN, { content: { kind: 'image' }, target: INTO_FIELD } as const]) {
      const output = bytesOf(await sign(await hybridForm(), options));
      const document = await loadDocument(asFileContent(output), recordingContext().ctx);
      expect(hasXfa(document)).toBe(true);
    }
  });
});

describe('documents it cannot open', () => {
  it('asks for the password of an encrypted document', async () => {
    expect((await refusal(await encryptedPdf()))?.kind).toBe('PasswordRequired');
  });

  it('calls a malformed document damaged', async () => {
    expect((await refusal(await truncatedPdf()))?.kind).toBe('CorruptDocument');
    expect((await refusal(headerOnly()))?.kind).toBe('CorruptDocument');
  });

  it('refuses bytes that are not a PDF with a kind, not a crash', async () => {
    expect(await refusal(notAPdf())).toBeDefined();
  });

  it('calls a damaged signature picture damaged, not the document', async () => {
    expect(await refusal(await onePagePdf(), DRAWN, { bytes: truncatedPng(), format: 'png' })).toEqual({
      kind: 'CorruptDocument',
      detail: { stage: 'stream' },
    });
  });
});

describe('signatures it cannot place', () => {
  const FILES = { kind: 'InvalidInput', detail: { expectation: 'file-selection' } };

  it('refuses a picture signature with no picture, and a typed one with a picture', async () => {
    const thrownWithout = await signPdf
      .run(inputs(await onePagePdf()), DRAWN, recordingContext().ctx)
      .catch((error: unknown) => error);
    expect(thrownWithout instanceof ToolErrorException ? thrownWithout.error : undefined).toEqual(FILES);
    expect(await refusal(await onePagePdf(), TYPED, PNG())).toEqual(FILES);
  });

  it('refuses two documents to sign', async () => {
    const thrown = await signPdf
      .run(
        inputOf([document_(await onePagePdf()), document_(await onePagePdf()), document_(onePixelPng(), 's.png', 'png')]),
        DRAWN,
        recordingContext().ctx,
      )
      .catch((error: unknown) => error);
    expect(thrown instanceof ToolErrorException ? thrown.error : undefined).toEqual(FILES);
  });

  it('refuses an empty typed signature, and one the font cannot draw', async () => {
    const typed = (text: string): SignPdfOptions => ({ ...TYPED, content: { kind: 'text', text, fontSizePt: 28 } });
    const TEXT = { kind: 'InvalidInput', detail: { expectation: 'text-value' } };
    expect(await refusal(await onePagePdf(), typed('   '))).toEqual(TEXT);
    expect(await refusal(await onePagePdf(), typed('عائشہ'))).toEqual(TEXT);
  });

  it('refuses a size no page can use', async () => {
    expect(
      await refusal(await onePagePdf(), { ...TYPED, content: { kind: 'text', text: 'A', fontSizePt: 500 } }),
    ).toEqual({ kind: 'InvalidInput', detail: { expectation: 'numeric-value' } });
  });

  it('refuses a page the document does not have', async () => {
    for (const pageIndex of [-1, 1, 0.5]) {
      expect(
        await refusal(await onePagePdf(), { ...DRAWN, target: { kind: 'page', pageIndex, placement: PLACEMENT } }),
      ).toEqual({ kind: 'InvalidInput', detail: { expectation: 'page-selection' } });
    }
  });

  it('refuses a placement no page can satisfy', async () => {
    expect(
      await refusal(await onePagePdf(), {
        ...DRAWN,
        target: { kind: 'page', pageIndex: 0, placement: { ...PLACEMENT, opacity: 4 } },
      }),
    ).toEqual({ kind: 'InvalidInput', detail: { expectation: 'numeric-value' } });
  });

  it('carries none of the typed signature in a refusal', async () => {
    const error = await refusal(await encryptedPdf(), TYPED);
    expect(JSON.stringify(error)).not.toContain('Ayesha');
  });
});

describe('cancellation', () => {
  it('stops when cancelled, rather than finishing', async () => {
    const controller = new AbortController();
    const { ctx } = recordingContext(controller.signal);
    controller.abort();
    await expect(signPdf.run(inputs(await onePagePdf(), PNG()), DRAWN, ctx)).rejects.toThrow();
  });
});

describeToolInvariants({
  directory: 'sign-pdf',
  shared: ['acroform', 'pdf-lib', 'overlay'],
  run: async () => sign(await everyFieldForm(), { content: { kind: 'image' }, target: INTO_FIELD }),
  refuse: () => refusal(notAPdf()),
});
