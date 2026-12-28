/**
 * Sign PDF — FR-118.
 *
 * Place a signature — drawn, typed, or an image — on a page of the document, where the person put
 * it or in the signature box the document already has. A tool is `(buffers, options) => buffers`
 * (INV-1).
 *
 * ## A visual signature, and nothing more
 *
 * This draws a picture of a signature onto the page. It is not a digital signature: there is no
 * certificate, no cryptographic seal, and nothing that proves who drew it or that the document has
 * not changed since. A signature field it is placed into stays unsigned in that sense (`/V` is not
 * written), because writing one without a real signature dictionary would make a reader report a
 * broken signature. The route says so in words, because the word "sign" promises more than this
 * does and the difference matters to anybody who is asked for a signature in a legal context.
 *
 * ## Assembly, from parts that already exist
 *
 * Drawn and uploaded signatures are images, and arrive the way a watermark's image does — as a
 * second document, sorted by format, because options must be plain data and `PlainOptions`
 * rejects a `Uint8Array` (DC-06, FR-601). They are drawn by `drawPlacedImage`, whose heading
 * already anticipated this tool. A typed signature is `drawPlacedText` in Times Italic. The
 * position is an `OverlayPlacement` anchored with `anchoredOrigin`, the same geometry the preview
 * uses. What is new is only the second kind of target: a signature field, found by the AcroForm
 * reader's `placesOf`, into whose box the signature is fitted.
 *
 * ## It does not touch the form
 *
 * pdf-lib's `getForm()` deletes an XFA packet as a side effect, so this never calls it: the
 * signature field is found through the low-level AcroForm, and the technology is decided the same
 * way. A pure XFA document is refused with `UnsupportedFormat{xfa-form}` — a reader that
 * understands XFA draws the XFA and not the page, so a signature drawn onto the page would be
 * invisible exactly where the form is meant to be read, which is the silent failure FR-118's XFA
 * test exists for. A hybrid is signed, and keeps its XFA.
 *
 * > FR-100, FR-118, FR-601, INV-1, INV-6, UI-10, DC-06
 */

import { StandardFonts, type PDFDocument, type PDFFont, type PDFImage } from 'pdf-lib';
import {
  asFileContent,
  checkAcceptedFormats,
  checkOverlayPlacement,
  createError,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  ToolErrorException,
  type ContentSize,
  type FormatId,
  type InputDocument,
  type OverlayPlacement,
  type PageBox,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { technologyOf, type FormTechnology } from '../acroform/fields.js';
import { findSignatureField } from '../acroform/signature.js';
import { saveDocument } from '../pdf-lib/document.js';
import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { openSingleDocument } from '../pdf-lib/single.js';
import { drawPlacedImage, embedOverlayImage, imageExtent } from '../overlay/image.js';
import {
  checkDrawableText,
  checkFontSize,
  drawPlacedText,
  embedOverlayFont,
  textExtent,
} from '../overlay/text.js';

/** The document, and the two image formats a signature may arrive as. */
const SIGN_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf', 'png', 'jpg']);
const IMAGE_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['png', 'jpg']);

/**
 * What the signature is.
 *
 * A drawn signature and an uploaded one are the same thing to the tool — an image — so there are
 * two kinds rather than three. Which way the person made the image is the interface's business.
 */
export type SignatureContent =
  | { readonly kind: 'image' }
  | {
      readonly kind: 'text';
      /** The person's own typing: a wide `string` options may carry and errors may not. */
      readonly text: string;
      /** The size to set it in; in a signature field, the largest it may be. */
      readonly fontSizePt: number;
    };

/** Where it goes. */
export type SignatureTarget =
  | {
      readonly kind: 'page';
      /** Zero-based, as every page index in the system is. */
      readonly pageIndex: number;
      readonly placement: OverlayPlacement;
    }
  | {
      readonly kind: 'field';
      /** A signature field's fully qualified name, as the AcroForm reader reports it. */
      readonly fieldName: string;
    };

/** What signing can be told. */
export interface SignPdfOptions {
  readonly content: SignatureContent;
  readonly target: SignatureTarget;
}

/** A signature fitted into a field is centred in it, solid and upright, at the size that fits. */
const IN_FIELD: OverlayPlacement = Object.freeze({
  anchor: 'middle-centre',
  offsetXPt: 0,
  offsetYPt: 0,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

/**
 * How much of a field's box the signature may fill. Not all of it: ink touching the box's edge
 * reads as a signature that did not fit, and a field's border is usually drawn just inside it.
 */
const FIELD_FILL = 0.9; // config-exempt: a margin inside a signature box, not a setting

/** The PDF and, for an image signature, the image — sorted by format, never by position. */
function inputsOf(
  input: ToolInput,
  content: SignatureContent,
): { readonly document: InputDocument; readonly image: InputDocument | undefined } {
  const wrongFormat = checkAcceptedFormats(input.documents, SIGN_FORMATS);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);

  const documents = input.documents.filter((entry) => entry.format === 'pdf');
  const images = input.documents.filter((entry) => IMAGE_FORMATS.includes(entry.format));
  const document = documents[0];
  const image = images[0];

  // One document to sign, and an image if and only if the signature is one. Each is a selection
  // the caller has to change, which is what `file-selection` says (UI-10).
  if (documents.length !== 1 || images.length > 1 || document === undefined) {
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }
  if ((content.kind === 'image') !== (image !== undefined)) {
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }
  return { document, image };
}

/** Refuse a signature that cannot be drawn, before the document is opened. */
function checkContent(content: SignatureContent): void {
  if (content.kind !== 'text') return;
  const badSize = checkFontSize(content.fontSizePt);
  if (badSize !== undefined) throwToolError(badSize);
  if (content.text.trim().length === 0) {
    throwToolError(createError('InvalidInput', { expectation: 'text-value' }));
  }
}

/** The page and box to draw into, and the placement to draw with, or a refusal. */
function destinationOf(
  document: PDFDocument,
  pageCount: number,
  target: SignatureTarget,
): { readonly pageIndex: number; readonly box: PageBox; readonly placement: OverlayPlacement } {
  if (target.kind === 'page') {
    const badPlacement = checkOverlayPlacement(target.placement);
    if (badPlacement !== undefined) throwToolError(badPlacement);
    if (!Number.isInteger(target.pageIndex) || target.pageIndex < 0 || target.pageIndex >= pageCount) {
      throwToolError(createError('InvalidInput', { expectation: 'page-selection' }));
    }
    // The crop box, as every overlay tool uses: what a reader shows is what the anchor means.
    const box = document.getPage(target.pageIndex).getCropBox();
    return { pageIndex: target.pageIndex, box, placement: target.placement };
  }

  const field = findSignatureField(document, target.fieldName);
  if (field === undefined) {
    // A field this document does not have: the caller named a box that is not there.
    throwToolError(createError('InvalidInput', { expectation: 'position' }));
  }
  return { pageIndex: field.pageIndex, box: field.rect, placement: IN_FIELD };
}

/** The size of the drawn signature before `placement.scale`, and the font size for text. */
function extentOf(
  content: SignatureContent,
  target: SignatureTarget,
  box: PageBox,
  page: PageBox,
  drawing: { readonly font: PDFFont | undefined; readonly image: PDFImage | undefined },
): { readonly extent: ContentSize; readonly fontSizePt: number } {
  const room: PageBox = { ...box, width: box.width * FIELD_FILL, height: box.height * FIELD_FILL };

  if (content.kind === 'text' && drawing.font !== undefined) {
    const font = drawing.font;
    // In a field, the size that fits, never larger than asked for; on a page, the size asked for.
    const fits =
      target.kind === 'field'
        ? Math.min(
            room.width / font.widthOfTextAtSize(content.text, 1),
            room.height / font.heightAtSize(1),
          )
        : Number.POSITIVE_INFINITY;
    const fontSizePt = Math.min(content.fontSizePt, fits);
    return { extent: textExtent(font, content.text, fontSizePt), fontSizePt };
  }

  if (drawing.image !== undefined) {
    // On a page, "as large as fits the page" with `scale` a fraction of it, as a watermark is.
    // In a field, as large as fits the box.
    return {
      extent: imageExtent(drawing.image, target.kind === 'field' ? room : page),
      fontSizePt: 0,
    };
  }

  // Unreachable: `inputsOf` pairs every image signature with an image and every text one is
  // given a font below. Handled rather than asserted away.
  return throwToolError(createError('Internal', {}));
}

/** Sign PDF. */
export const signPdf: ToolModule<SignPdfOptions> = defineTool<SignPdfOptions>({
  id: 'sign-pdf',
  run: async (input: ToolInput, options: SignPdfOptions, ctx: ToolContext): Promise<ToolOutput> => {
    checkContent(options.content);
    const { document: source, image: imageSource } = inputsOf(input, options.content);

    const { document, pageCount } = await openSingleDocument({ documents: [source] }, ctx);

    ctx.onProgress({ determinacy: 'indeterminate', stage: 'process' });

    let technology: FormTechnology;
    let destination: ReturnType<typeof destinationOf> | undefined;
    try {
      technology = technologyOf(document);
      destination =
        technology === 'xfa' ? undefined : destinationOf(document, pageCount, options.target);
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      // A refusal of ours passes through; anything else is a field tree pdf-lib could not walk.
      if (thrown instanceof ToolErrorException) throwToolError(thrown.error);
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
    }
    if (technology === 'xfa' || destination === undefined) {
      throwToolError(
        createError('UnsupportedFormat', { detected: 'pdf', accepted: ['pdf'], feature: 'xfa-form' }),
      );
    }

    const { pageIndex, box, placement } = destination;
    const page = document.getPage(pageIndex);

    const font =
      options.content.kind === 'text'
        ? await embedOverlayFont(document, ctx, StandardFonts.TimesRomanItalic)
        : undefined;
    const image =
      imageSource === undefined
        ? undefined
        : await embedOverlayImage(document, imageSource.bytes, imageSource.format, ctx);

    if (options.content.kind === 'text' && font !== undefined) {
      const badText = checkDrawableText(font, options.content.text);
      if (badText !== undefined) throwToolError(badText);
    }

    ctx.signal.throwIfAborted();
    const { extent, fontSizePt } = extentOf(options.content, options.target, box, page.getCropBox(), {
      font,
      image,
    });

    try {
      if (options.content.kind === 'text' && font !== undefined) {
        drawPlacedText(page, { text: options.content.text, font, fontSizePt, placement, box });
      } else if (image !== undefined) {
        drawPlacedImage(page, { image, placement, box, extent });
      }
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
    }

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(document, ctx);

    return {
      documents: [
        {
          suggestedName: derivedName(stemOf(source.name, source.format), ['signed'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
