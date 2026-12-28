/**
 * JPG to PDF — FR-111.
 *
 * One or more images in, one PDF out, one image to a page, in the order the caller gave them.
 * A tool is `(buffers, options) => buffers` (INV-1).
 *
 * ## It accepts PNG as well, on a route called JPG to PDF
 *
 * FR-111 says "convert one or more images" and the route is named for the format people
 * search for, which are two different things and both are right. Refusing a PNG on this route
 * would be the registry's keyword strategy leaking into the user's way: somebody who drops a
 * screenshot alongside three photographs is not making a mistake, and telling them to find a
 * different page for one of their files is the sort of thing that makes a tool feel like it
 * was built for its own convenience. The registry entry therefore accepts both, and the
 * refusal a non-image gets names both.
 *
 * ## Why this is the only Batch C tool that does not rasterise
 *
 * It goes the other way. FR-112 to FR-114 take pages apart into pictures; this assembles
 * pictures into pages, which is pdf-lib embedding an image and drawing it — no canvas, no
 * resolution, no bitmap, and none of the HW-02 arithmetic the other three need. The budget
 * here is the input, which intake already bounds in bytes.
 *
 * ## Memory, such as it is
 *
 * Each image is embedded, drawn and dropped inside the loop, so nothing but the growing
 * document is alive between pages. An image embedded in a PDF is stored compressed in the
 * form it arrived in — pdf-lib writes a JPEG's bytes through unchanged as a DCTDecode stream
 * — so the output is roughly the sum of the inputs and a run that intake accepted will fit.
 *
 * > FR-100, FR-111, INV-1, UI-04, UI-10, HW-02, PR-12, DC-06, FR-601
 */

import type { PDFDocument, PDFImage } from 'pdf-lib';
import {
  asFileContent,
  checkAcceptedFormats,
  checkDocumentCount,
  createError,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  type FormatId,
  type InputDocument,
  type ToolContext,
  type ToolError,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { newDocument, saveDocument } from '../pdf-lib/document.js';
import {
  checkMargin,
  pageSizeFor,
  placementFor,
  type Orientation,
  type PageSizeName,
} from './pages.js';

/** The images this tool accepts, and the list its refusal names. */
export const IMAGE_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['jpg', 'png']);

/** One image is a conversion; none is not. */
const AT_LEAST_ONE = Object.freeze({ min: 1 });

/** What a conversion can be told. */
export interface JpgToPdfOptions {
  /** A fixed sheet, or a page that takes each image's own shape. */
  readonly pageSize: PageSizeName;
  /** Which way round the sheet is. Ignored when the page takes the image's shape. */
  readonly orientation: Orientation;
  /** White space around the image, in points. 72 is an inch. */
  readonly marginPt: number;
}

/**
 * Why image decoding does not use `classifyDocumentFailure` — measured, not preferred.
 *
 * That classifier maps **any** `RangeError` to `OutOfMemory`, which is right for loading a
 * document and wrong here. A truncated PNG makes pdf-lib read a chunk length and index past
 * the end of the buffer, which raises a `RangeError` about bounds rather than about
 * allocation — so routing image failures through it told a user whose download was cut short
 * that their device had run out of memory and they should close some tabs. That is a
 * dead-end instruction for a problem whose actual fix is to fetch the file again.
 *
 * Telling the two apart by message is not available: the text of a `RangeError` is written by
 * the JavaScript engine, so matching it would work in one browser and not another, and the
 * budgets are measured on a phone. So this classifies by *phase*, which is the precedent
 * `DocumentPhase` already sets — and at this phase the bytes being decoded are an image the
 * user supplied, whose size intake has already bounded, so a damaged stream is the
 * overwhelmingly likelier of the two.
 *
 * The trade is stated rather than hidden: a genuine allocation failure embedding a very large
 * image is reported as a damaged file. That sends the user to re-export their image, which is
 * a wasted trip. The other way round sends a user with a truncated file to close tabs and
 * retry forever, which is a wasted trip they can repeat indefinitely — and it is the common
 * case, because truncated downloads are routine and intake caps the input size.
 */
function classifyImageFailure(): ToolError {
  return createError('CorruptDocument', { stage: 'stream' });
}

/** Embed one image, by the format content inspection established at intake (FR-220). */
async function embedImage(
  document: PDFDocument,
  source: InputDocument,
  ctx: ToolContext,
): Promise<PDFImage> {
  try {
    // By the established format rather than by sniffing the bytes again here: intake already
    // did that, and a tool that guessed a second time would be a second answer to one
    // question. `png` and `jpg` are the only two the registry entry admits.
    return source.format === 'png'
      ? await document.embedPng(source.bytes)
      : await document.embedJpg(source.bytes);
  } catch {
    ctx.signal.throwIfAborted();
    // A file that passed a format sniff and will not decode is damaged, and saying so is the
    // difference between a user retrying with a better copy and a user thinking we are broken.
    // `stream` because an image is one: the bytes inside it are what failed.
    throwToolError(classifyImageFailure());
  }
}

/** JPG to PDF. */
export const jpgToPdf: ToolModule<JpgToPdfOptions> = defineTool<JpgToPdfOptions>({
  id: 'jpg-to-pdf',
  run: async (input: ToolInput, options: JpgToPdfOptions, ctx: ToolContext): Promise<ToolOutput> => {
    const badMargin = checkMargin(options.marginPt);
    if (badMargin !== undefined) throwToolError(badMargin);

    const wrongCount = checkDocumentCount(input.documents, AT_LEAST_ONE);
    if (wrongCount !== undefined) throwToolError(wrongCount);

    const wrongFormat = checkAcceptedFormats(input.documents, IMAGE_FORMATS);
    if (wrongFormat !== undefined) throwToolError(wrongFormat);

    const first = input.documents[0];
    if (first === undefined) {
      // Unreachable past the count check, handled rather than asserted away under
      // `noUncheckedIndexedAccess`, with the kind that check would have produced.
      throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
    }

    const document = await newDocument();

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: input.documents.length,
    });

    for (const [index, source] of input.documents.entries()) {
      ctx.signal.throwIfAborted();

      const image = await embedImage(document, source, ctx);
      const size = { widthPx: image.width, heightPx: image.height };
      const page = pageSizeFor(options.pageSize, options.orientation, size, options.marginPt);
      const placement = placementFor(page, size, options.marginPt);

      const added = document.addPage([page.widthPt, page.heightPt]);
      added.drawImage(image, placement);

      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: index + 1,
        total: input.documents.length,
      });
    }

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(document, ctx);

    return {
      documents: [
        {
          // Named after the first image, which is what the user sees first in the selection
          // and therefore what they will look for in their downloads folder. A name built
          // from all of them would be unusable past about three files.
          suggestedName: derivedName(stemOf(first.name, first.format), ['converted'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
