/**
 * Add watermark — FR-109.
 *
 * Stamp text or an image across the chosen pages, with opacity, rotation, scale and tiling. A
 * tool is `(buffers, options) => buffers` (INV-1).
 *
 * ## The image arrives as a second document, because it cannot arrive any other way
 *
 * This is the one tool in the batch that takes two inputs, and the reason is the contract
 * rather than a preference. Options must be plain data — they cross a `postMessage` boundary
 * (DC-06) and must serialise to a request body for the server-side equivalent (FR-601) — and
 * `PlainOptions` rejects a `Uint8Array`, because it is an object with methods. A watermark
 * image in `options.imageBytes` does not compile, and that is the type system being right:
 * fifty megabytes of PNG in a structured clone is exactly the main-thread block PR-12
 * forbids, where a second `InputDocument` is transferred rather than copied.
 *
 * So the registry entry declares `maximumDocuments: 2` and three accepted formats, and this
 * tool sorts them: exactly one PDF, and an image if and only if the content is an image. The
 * sorting is by `format`, which content inspection established (FR-220), never by position —
 * a caller has no reason to know which order we want them in, and a drop of two files has no
 * order at all.
 *
 * ## Tiling is the same draw call in a smaller box
 *
 * `tilesOf` returns one cell for the untiled case and a grid for the tiled one, so there is a
 * single loop rather than two branches. The content is *sized* against the page and *placed*
 * against the cell: four across should be a quarter of the page each, and the anchor is what
 * lets the whole grid be nudged. See `tiling.ts`.
 *
 * ## What a watermark is not
 *
 * It is drawn on top of the page's existing content, which is what a watermark is, and it is
 * removable by anybody with a PDF editor — the original content is untouched underneath it.
 * This is not a redaction (FR-122) and not a security control: a visible mark deters casual
 * reuse and nothing more. The route says so in words.
 *
 * > FR-100, FR-109, FR-122, INV-1, UI-04, UI-10, HW-02, PR-12, DC-06, FR-601
 */

import {
  allPages,
  anchoredOrigin,
  asFileContent,
  checkAcceptedFormats,
  checkOverlayPlacement,
  checkPageSelection,
  createError,
  defineTool,
  derivedName,
  normalisedPages,
  stemOf,
  throwToolError,
  type FormatId,
  type InputDocument,
  type OverlayPlacement,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument } from '../pdf-lib/single.js';
import { drawPlacedImage, embedOverlayImage, imageExtent } from '../overlay/image.js';
import { liesOutside } from '../overlay/geometry.js';
import {
  checkDrawableText,
  checkFontSize,
  drawPlacedText,
  embedOverlayFont,
  textExtent,
} from '../overlay/text.js';
import { tilesOf, tilingIsValid, type WatermarkTiling } from '../overlay/tiling.js';

export type { WatermarkTiling } from '../overlay/tiling.js';

/** What this tool accepts: the document, and the two image formats FR-109 names. */
const WATERMARK_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf', 'png', 'jpg']);

/** The image formats among them. */
const IMAGE_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['png', 'jpg']);

/**
 * What is being stamped.
 *
 * A discriminated union rather than a `source: 'text' | 'image'` beside an optional `text` and
 * an optional `fontSizePt`, because the flat shape admits an image watermark with a font size
 * and a text watermark with no text — two states the interface cannot produce and a
 * programmatic caller (FR-601) produces by forgetting a field. Here they do not compile.
 */
export type WatermarkContent =
  | {
      readonly kind: 'text';
      /**
       * The words. A wide `string`, which error details may not carry and options must: this
       * is the user's own typing, not something read out of their document.
       */
      readonly text: string;
      readonly fontSizePt: number;
    }
  | { readonly kind: 'image' };

/** What watermarking can be told. */
export interface AddWatermarkOptions {
  readonly pages: 'all' | readonly number[];
  readonly placement: OverlayPlacement;
  readonly content: WatermarkContent;
  readonly tiling: WatermarkTiling;
}

/** The PDF and, where there is one, the image — sorted by format rather than by position. */
interface WatermarkInputs {
  readonly document: InputDocument;
  readonly image: InputDocument | undefined;
}

/**
 * Sort the inputs, or refuse.
 *
 * `openSingleDocument` cannot do this: it is defined for exactly one document and this tool
 * legitimately has two. What it *can* do is the rest, which is why the document is handed back
 * to it below rather than loaded here.
 */
function inputsOf(input: ToolInput, content: WatermarkContent): WatermarkInputs {
  const wrongFormat = checkAcceptedFormats(input.documents, WATERMARK_FORMATS);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);

  const documents = input.documents.filter((entry) => entry.format === 'pdf');
  const images = input.documents.filter((entry) => IMAGE_FORMATS.includes(entry.format));

  // Exactly one PDF. Two is not a reading of "watermark these documents" this tool offers —
  // the page selection would refer to two different documents, which is the reason every page
  // tool takes one.
  if (documents.length !== 1 || images.length > 1) {
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }

  const document = documents[0];
  if (document === undefined) {
    // Unreachable past the count check, and handled rather than asserted away under
    // `noUncheckedIndexedAccess`.
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }

  // An image watermark with no image, or a text watermark with one. Both are a selection the
  // caller has to change, which is what `file-selection` says (UI-10).
  const image = images[0];
  if (content.kind === 'image' && image === undefined) {
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }

  return { document, image };
}

/** Add watermark. */
export const addWatermark: ToolModule<AddWatermarkOptions> = defineTool<AddWatermarkOptions>({
  id: 'add-watermark',
  run: async (
    input: ToolInput,
    options: AddWatermarkOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const badPlacement = checkOverlayPlacement(options.placement);
    if (badPlacement !== undefined) throwToolError(badPlacement);

    if (!tilingIsValid(options.tiling)) {
      throwToolError(createError('InvalidInput', { expectation: 'numeric-value' }));
    }

    if (options.content.kind === 'text') {
      const badSize = checkFontSize(options.content.fontSizePt);
      if (badSize !== undefined) throwToolError(badSize);
      if (options.content.text.length === 0) {
        throwToolError(createError('InvalidInput', { expectation: 'text-value' }));
      }
    }

    const { document: source, image: imageSource } = inputsOf(input, options.content);

    const { document, pageCount } = await openSingleDocument({ documents: [source] }, ctx);

    const marking =
      options.pages === 'all' ? allPages(pageCount) : normalisedPages(options.pages);

    const badSelection = checkPageSelection(marking, pageCount);
    if (badSelection !== undefined) throwToolError(badSelection);

    // Embedded once for the whole document, not once per page: a font or an image embedded per
    // page would be five hundred copies of the same object in the output file.
    const font =
      options.content.kind === 'text' ? await embedOverlayFont(document, ctx) : undefined;
    const image =
      imageSource === undefined || options.content.kind !== 'image'
        ? undefined
        : await embedOverlayImage(document, imageSource.bytes, imageSource.format, ctx);

    if (options.content.kind === 'text' && font !== undefined) {
      // Once, before any page is touched, so a document is never half-marked and a long run
      // does not report the same message per page.
      const badText = checkDrawableText(font, options.content.text);
      if (badText !== undefined) throwToolError(badText);
    }

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: marking.length,
    });

    try {
      for (const [index, pageIndex] of marking.entries()) {
        ctx.signal.throwIfAborted();

        const page = document.getPage(pageIndex);
        // The crop box: it is the area a reader displays, so a watermark centred on a cropped
        // page is centred on what the user sees rather than on the trimmed-away sheet.
        const box = page.getCropBox();

        // Sized against the page and placed against the cell — see the module heading.
        const extent =
          options.content.kind === 'text' && font !== undefined
            ? textExtent(font, options.content.text, options.content.fontSizePt)
            : image === undefined
              ? undefined
              : imageExtent(image, box);

        if (extent === undefined) {
          // Unreachable: `inputsOf` refuses an image watermark with no image and `font` is
          // built for every text one. Handled rather than asserted away.
          throwToolError(createError('Internal', {}));
        }

        for (const tile of tilesOf(box, options.tiling)) {
          ctx.signal.throwIfAborted();

          if (options.content.kind === 'text' && font !== undefined) {
            drawPlacedText(page, {
              text: options.content.text,
              font,
              fontSizePt: options.content.fontSizePt,
              placement: options.placement,
              box: tile,
            });
            continue;
          }

          if (image !== undefined) {
            // Nothing to draw where the content would fall wholly outside the visible page: an
            // image tile is a reference to an embedded image, and a reference to something
            // nobody can see is file size for nothing. Checked *before* drawing, which is the
            // only order in which it saves anything — the first version of this line checked
            // afterwards and skipped nothing at all.
            const scaled = {
              widthPt: extent.widthPt * options.placement.scale,
              heightPt: extent.heightPt * options.placement.scale,
            };
            const origin = anchoredOrigin(options.placement, tile, extent);
            if (liesOutside(origin, scaled, box)) continue;

            drawPlacedImage(page, { image, placement: options.placement, box: tile, extent });
          }
        }

        ctx.onProgress({
          determinacy: 'determinate',
          stage: 'process',
          completed: index + 1,
          total: marking.length,
        });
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
          suggestedName: derivedName(
            stemOf(source.name, source.format),
            ['watermarked'],
            'pdf',
          ),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
