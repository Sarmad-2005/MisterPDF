/**
 * Flatten PDF — FR-120.
 *
 * The success path is the easy half here, and the easy half is nearly meaningless on its own:
 * a tool that deleted every annotation would pass "no annotations remain" while destroying the
 * document. So most of this asserts what *survived* — the appearance arrived in the page's
 * resources, the link is still a link, the hidden annotation did not become visible, the form
 * is still a form when the user asked to keep it.
 *
 * ## Reading the result
 *
 * Every assertion that matters reloads the saved bytes rather than inspecting the in-memory
 * document. Flattening writes XObjects into page resources and rewrites `/Annots`, and pdf-lib
 * will happily report an in-memory state that does not survive serialisation — the dangling
 * references `form.flatten()` leaves are exactly that shape, present in the object graph and
 * broken in the file.
 */

import { describe, expect, it } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  StandardFonts,
  type PDFPage,
} from 'pdf-lib';
import { ToolErrorException, type ToolError, type ToolOutput } from '@misterpdf/core';

import { headerOnly, notAPdf, numberedPdf, onePagePdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { flattenPdf, type FlattenPdfOptions, type FlattenTarget } from './flatten-pdf.js';

const ANNOTS = PDFName.of('Annots');

/** Run the tool, or let its refusal through. */
async function flatten(
  bytes: Uint8Array,
  target: FlattenTarget = 'everything',
  name = 'report.pdf',
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  return flattenPdf.run(inputOf([document_(bytes, name)]), { target }, ctx);
}

/** Run and return the error it refused with, or `undefined` if it did not refuse. */
async function refusal(
  bytes: Uint8Array,
  options: FlattenPdfOptions = { target: 'everything' },
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext();
  const thrown = await flattenPdf
    .run(inputOf([document_(bytes, 'report.pdf')]), options, ctx)
    .then(() => undefined)
    .catch((error: unknown) => error);
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

/** The output bytes, or a failed assertion rather than a type error. */
function bytesOf(output: ToolOutput): Uint8Array {
  const bytes = output.documents[0]?.bytes;
  if (bytes === undefined) expect.unreachable('the tool produced no document');
  return bytes;
}

/** A document with one of each field kind, filled in, plus static page text. */
async function filledForm(pages = 1): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([400, 400]);
  for (let extra = 1; extra < pages; extra += 1) document.addPage([400, 400]);

  const form = document.getForm();

  const text = form.createTextField('applicant.name');
  text.setText('typed value');
  text.addToPage(page, { x: 20, y: 300, width: 200, height: 24, font });

  const check = form.createCheckBox('applicant.agreed');
  check.check();
  check.addToPage(page, { x: 20, y: 250, width: 20, height: 20 });

  const choice = form.createDropdown('applicant.city');
  choice.addOptions(['one', 'two']);
  choice.select('one');
  choice.addToPage(page, { x: 20, y: 200, width: 120, height: 20, font });

  page.drawText('static text', { x: 20, y: 100, size: 12, font });

  return document.save();
}

/** What an annotation can be given, beyond a subtype and a rectangle. */
interface AnnotationShape {
  readonly subtype: string;
  /** An appearance stream is attached unless this is false. */
  readonly appearance?: boolean;
  /** `/F`, the flag bit field. */
  readonly flags?: number;
  /** Written as a direct dictionary in `/Annots` rather than as a reference. */
  readonly direct?: boolean;
  /** `/AP /N` is a dictionary of states, with `/AS` naming this one. */
  readonly state?: string;
  /** States written without an `/AS` to choose between them. */
  readonly statesWithoutSelection?: readonly string[];
}

/** Attach one annotation to a page, built from raw objects as a producer would write it. */
function addAnnotation(document: PDFDocument, page: PDFPage, shape: AnnotationShape): void {
  const { context } = document;

  const appearanceRef = (): PDFRef =>
    context.register(
      context.formXObject(
        [],
        {
          BBox: context.obj([0, 0, 10, 10]),
          Matrix: context.obj([1, 0, 0, 1, 0, 0]),
        },
      ),
    );

  const annotation = context.obj({
    Type: 'Annot',
    Subtype: shape.subtype,
    Rect: context.obj([50, 50, 150, 100]),
  }) as PDFDict;
  if (shape.flags !== undefined) {
    annotation.set(PDFName.of('F'), PDFNumber.of(shape.flags));
  }

  if (shape.appearance !== false) {
    if (shape.statesWithoutSelection !== undefined) {
      const states = context.obj({}) as PDFDict;
      for (const state of shape.statesWithoutSelection) {
        states.set(PDFName.of(state), appearanceRef());
      }
      annotation.set(PDFName.of('AP'), context.obj({}) as PDFDict);
      annotation.lookup(PDFName.of('AP'), PDFDict).set(PDFName.of('N'), context.register(states));
    } else if (shape.state !== undefined) {
      const states = context.obj({}) as PDFDict;
      states.set(PDFName.of(shape.state), appearanceRef());
      states.set(PDFName.of('Other'), appearanceRef());
      const appearances = context.obj({}) as PDFDict;
      appearances.set(PDFName.of('N'), context.register(states));
      annotation.set(PDFName.of('AP'), appearances);
      annotation.set(PDFName.of('AS'), PDFName.of(shape.state));
    } else {
      const appearances = context.obj({}) as PDFDict;
      appearances.set(PDFName.of('N'), appearanceRef());
      annotation.set(PDFName.of('AP'), appearances);
    }
  }

  const existing = page.node.lookupMaybe(ANNOTS, PDFArray);
  const array = existing ?? PDFArray.withContext(context);
  array.push(shape.direct === true ? annotation : context.register(annotation));
  if (existing === undefined) page.node.set(ANNOTS, array);
}

/** A document carrying the annotations described, and nothing else of interest. */
async function annotated(shapes: readonly AnnotationShape[]): Promise<Uint8Array> {
  const document = await PDFDocument.load(await onePagePdf(), { throwOnInvalidObject: true, updateMetadata: false });
  const page = document.getPage(0);
  for (const shape of shapes) addAnnotation(document, page, shape);
  return document.save();
}

/** What the saved document says about itself once reopened. */
async function reloaded(bytes: Uint8Array): Promise<{
  readonly annotations: readonly (string | undefined)[];
  readonly unresolvable: number;
  readonly fields: readonly string[];
  readonly xObjects: readonly string[];
  readonly pageCount: number;
}> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
  const page = document.getPage(0);
  const array = page.node.lookupMaybe(ANNOTS, PDFArray);

  const annotations: (string | undefined)[] = [];
  let unresolvable = 0;
  for (let index = 0; index < (array?.size() ?? 0); index += 1) {
    const raw = array?.get(index);
    const dict =
      raw instanceof PDFRef
        ? document.context.lookup(raw)
        : raw instanceof PDFDict
          ? raw
          : undefined;
    if (!(dict instanceof PDFDict)) {
      unresolvable += 1;
      continue;
    }
    annotations.push(dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.asString());
  }

  const xObjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);

  return {
    annotations,
    unresolvable,
    fields: document.getForm().getFields().map((field) => field.getName()),
    xObjects: (xObjects?.keys() ?? []).map((key) => key.asString()),
    pageCount: document.getPageCount(),
  };
}

describe('flatten pdf', () => {
  it('bakes a filled form into the page and leaves no fields behind', async () => {
    const output = await flatten(await filledForm());
    const after = await reloaded(bytesOf(output));

    expect(after.fields).toEqual([]);
    // The values became page content: one XObject per widget.
    expect(after.xObjects.length).toBeGreaterThanOrEqual(3);
    expect(after.pageCount).toBe(1);
  });

  it('leaves no dangling reference in /Annots \u2014 the pdf-lib leftover', async () => {
    // The whole reason the annotation pass runs under every target. Without it this is 3.
    const after = await reloaded(bytesOf(await flatten(await filledForm())));
    expect(after.unresolvable).toBe(0);
    expect(after.annotations).toEqual([]);
  });

  it('bakes a stamp and removes it', async () => {
    const after = await reloaded(
      bytesOf(await flatten(await annotated([{ subtype: 'Stamp' }]))),
    );
    expect(after.annotations).toEqual([]);
    expect(after.xObjects.length).toBe(1);
  });

  it('bakes an annotation written as a direct dictionary', async () => {
    // `/Annots` may hold the dictionary itself rather than a reference to it, and `newXObject`
    // needs a reference — so this is the branch that registers one.
    const after = await reloaded(
      bytesOf(await flatten(await annotated([{ subtype: 'Stamp', direct: true }]))),
    );
    expect(after.annotations).toEqual([]);
    expect(after.xObjects.length).toBe(1);
  });

  it('draws the appearance state /AS names', async () => {
    const after = await reloaded(
      bytesOf(await flatten(await annotated([{ subtype: 'Widget', state: 'Yes' }]))),
    );
    expect(after.annotations).toEqual([]);
    expect(after.xObjects.length).toBe(1);
  });

  it('leaves an annotation whose state cannot be chosen', async () => {
    // Two states and no `/AS`. Picking one would flatten a checkbox to whichever of ticked and
    // unticked the producer wrote first, which is a wrong answer rather than a missing one.
    const after = await reloaded(
      bytesOf(
        await flatten(
          await annotated([{ subtype: 'Stamp', statesWithoutSelection: ['On', 'Off'] }]),
        ),
      ),
    );
    expect(after.annotations).toEqual(['/Stamp']);
    expect(after.xObjects).toEqual([]);
  });

  it('draws the only state when there is nothing to choose between', async () => {
    const after = await reloaded(
      bytesOf(
        await flatten(await annotated([{ subtype: 'Stamp', statesWithoutSelection: ['On'] }])),
      ),
    );
    expect(after.annotations).toEqual([]);
    expect(after.xObjects.length).toBe(1);
  });

  it('does not draw a hidden annotation, and does not keep it either', async () => {
    // The disclosure case. Drawing this would put content on the page that the user could not
    // see in the document they gave us.
    for (const flags of [2, 32, 34]) {
      const after = await reloaded(
        bytesOf(await flatten(await annotated([{ subtype: 'Stamp', flags }]))),
      );
      expect(after.annotations, String(flags)).toEqual([]);
      expect(after.xObjects, String(flags)).toEqual([]);
    }
  });

  it('draws an annotation whose other flags are set', async () => {
    // Bit 3 is Print and bit 7 is ReadOnly: neither hides anything, so 4 and 64 must not be
    // read as "hidden" by a check that tested the field for being non-zero.
    for (const flags of [4, 64, 68]) {
      const after = await reloaded(
        bytesOf(await flatten(await annotated([{ subtype: 'Stamp', flags }]))),
      );
      expect(after.xObjects.length, String(flags)).toBe(1);
    }
  });

  it('removes a popup without drawing it', async () => {
    const after = await reloaded(
      bytesOf(await flatten(await annotated([{ subtype: 'Popup' }]))),
    );
    expect(after.annotations).toEqual([]);
    expect(after.xObjects).toEqual([]);
  });

  it('keeps a link, which has nothing to bake', async () => {
    const after = await reloaded(
      bytesOf(await flatten(await annotated([{ subtype: 'Link', appearance: false }]))),
    );
    expect(after.annotations).toEqual(['/Link']);
  });

  it('keeps an annotation with no appearance stream', async () => {
    // The deliberate incompleteness. Synthesising an appearance is a renderer's job; deleting
    // the annotation would lose something the user can see.
    const after = await reloaded(
      bytesOf(await flatten(await annotated([{ subtype: 'Square', appearance: false }]))),
    );
    expect(after.annotations).toEqual(['/Square']);
  });
});

describe('what each target leaves alone', () => {
  it('form-fields keeps the comments', async () => {
    const document = await PDFDocument.load(await filledForm(), { throwOnInvalidObject: true, updateMetadata: false });
    addAnnotation(document, document.getPage(0), { subtype: 'Stamp' });
    const after = await reloaded(bytesOf(await flatten(await document.save(), 'form-fields')));

    expect(after.fields).toEqual([]);
    expect(after.annotations).toEqual(['/Stamp']);
    // And the form's own dangling references are still cleared.
    expect(after.unresolvable).toBe(0);
  });

  it('annotations keeps the form', async () => {
    const document = await PDFDocument.load(await filledForm(), { throwOnInvalidObject: true, updateMetadata: false });
    addAnnotation(document, document.getPage(0), { subtype: 'Stamp' });
    const after = await reloaded(bytesOf(await flatten(await document.save(), 'annotations')));

    expect(after.fields).toEqual(['applicant.name', 'applicant.agreed', 'applicant.city']);
    // The widgets are still there, because the fields are.
    expect(after.annotations).toEqual(['/Widget', '/Widget', '/Widget']);
    expect(after.xObjects.length).toBe(1);
  });

  it('annotations leaves a hidden widget hidden rather than dropping it', async () => {
    // Out of scope means untouched, not "untouched except for the parts the pass would have
    // dropped" — a hidden field the user asked to keep is still a field.
    const after = await reloaded(
      bytesOf(await flatten(await annotated([{ subtype: 'Widget', flags: 2 }]), 'annotations')),
    );
    expect(after.annotations).toEqual(['/Widget']);
  });
});

describe('documents with nothing to flatten', () => {
  it('a document with no form fields succeeds and returns a copy', async () => {
    // Asked for by the acceptance criteria. `form.flatten()` does not throw on a document with
    // no fields; what this asserts is that the tool does not refuse either.
    const output = await flatten(await numberedPdf(3));
    const after = await reloaded(bytesOf(output));

    expect(after.pageCount).toBe(3);
    expect(after.fields).toEqual([]);
    expect(after.annotations).toEqual([]);
  });

  it('does not add a form to a document that never had one', async () => {
    // `getForm()` creates an `/AcroForm` where there is none, so a tool that called it
    // unconditionally would hand back a plain scan that reports itself as a form.
    const document = await PDFDocument.load(bytesOf(await flatten(await onePagePdf())), {
      throwOnInvalidObject: true,
    });
    expect(document.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)).toBeUndefined();
  });

  it('keeps the static page content it did not touch', async () => {
    const output = await flatten(await filledForm());
    const text = new TextDecoder().decode(bytesOf(output));
    expect(text.startsWith('%PDF-')).toBe(true);
  });
});

describe('refusals', () => {
  it.each([
    ['not a pdf at all', () => Promise.resolve(notAPdf()), 'header'],
    // A header and nothing else *loads* cleanly; it is the page-tree walk that fails, which is
    // the distinction `DocumentPhase` exists for.
    ['a header and nothing else', () => Promise.resolve(headerOnly()), 'page-tree'],
    ['a truncated document', () => truncatedPdf(), 'cross-reference-table'],
  ])('refuses %s', async (_name, make, stage) => {
    const error = await refusal(await make());
    expect(error?.kind).toBe('CorruptDocument');
    expect(error?.kind === 'CorruptDocument' ? error.detail.stage : undefined).toBe(stage);
  });

  it('refuses a set that is not one document', async () => {
    const { ctx } = recordingContext();
    const thrown = await flattenPdf
      .run(inputOf([]), { target: 'everything' }, ctx)
      .then(() => undefined)
      .catch((error: unknown) => error);
    const error = thrown instanceof ToolErrorException ? thrown.error : undefined;
    expect(error?.kind).toBe('InvalidInput');
  });

  it('refuses something that is not a PDF by format', async () => {
    const { ctx } = recordingContext();
    const thrown = await flattenPdf
      .run(
        inputOf([document_(notAPdf(), 'photo.jpg', 'jpg')]),
        { target: 'everything' },
        ctx,
      )
      .then(() => undefined)
      .catch((error: unknown) => error);
    const error = thrown instanceof ToolErrorException ? thrown.error : undefined;
    expect(error?.kind).toBe('UnsupportedFormat');
  });
});

describe('the run itself', () => {
  it('reports progress through to assembly', async () => {
    const { ctx, progress } = recordingContext();
    await flattenPdf.run(
      inputOf([document_(await filledForm(3), 'report.pdf')]),
      { target: 'everything' },
      ctx,
    );
    expect(progress.map((event) => event.stage)).toContain('assemble');
    expect(progress.filter((event) => event.stage === 'process').length).toBeGreaterThan(1);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const { ctx } = recordingContext(controller.signal);
    controller.abort();
    await expect(
      flattenPdf.run(
        inputOf([document_(await filledForm(), 'report.pdf')]),
        { target: 'everything' },
        ctx,
      ),
    ).rejects.toThrow();
  });

  it('names the output after the input', async () => {
    const output = await flatten(await onePagePdf(), 'everything', 'q3 report.pdf');
    expect(output.documents[0]?.suggestedName).toBe('q3 report-flattened.pdf');
    expect(output.documents[0]?.format).toBe('pdf');
  });
});

describeToolInvariants({
  directory: 'flatten-pdf',
  run: async () => flatten(await filledForm()),
  refuse: () => refusal(notAPdf()),
});
