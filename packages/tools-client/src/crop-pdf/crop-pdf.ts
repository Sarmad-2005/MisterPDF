/**
 * Crop PDF — FR-107.
 *
 * Narrow the visible area of the chosen pages, or of all of them, to a rectangle the user
 * drew over a preview. A tool is `(buffers, options) => buffers` (INV-1).
 *
 * ## The box is fractions, and that is the whole of the design
 *
 * A document's pages are not all the same size. A crop expressed in absolute points —
 * "20 points in from each edge of an A4 page" — applied to a document holding one A4 page
 * and one A3 drawing crops the drawing to a corner of itself, and the person who drew one
 * box over a preview of page 1 did not ask for that. The same box as fractions crops both
 * proportionally, which is what they meant.
 *
 * The fractions are resolved against each page's *own* current box by `boxWithin`, so this
 * composes: cropping a document twice narrows it twice, rather than measuring the second
 * crop against a page the reader is no longer showing.
 *
 * ## It edits in place, like rotation and unlike the rest of Batch A
 *
 * One entry in each page's dictionary changes. Nothing about which pages the document has,
 * or in what order, is touched — so copying pages into a fresh document would rewrite the
 * page tree and re-resolve shared resources to no purpose, and would lose everything a copy
 * does not carry: document metadata, outlines, form fields, annotations. The same reasoning
 * `rotate-pages.ts` sets out at length.
 *
 * ## Cropping hides content; it does not remove it
 *
 * This is the one thing about this tool worth being loud about. A `/CropBox` tells a reader
 * which part of the page to display. The content outside it is still in the page's content
 * stream, and text in that region is still extractable and still copy-pasteable — so a crop
 * is not a redaction, and must never be described as one. FR-122 is the requirement for
 * removing content such that it is unrecoverable, it is safety-critical, and it is a
 * different tool.
 *
 * Setting `/MediaBox` as well would not change that. It would change the page's physical
 * size, which affects printing and which a person cropping a scan's margins away has not
 * asked for, and the hidden content would still be there. So the box this sets is the crop
 * box, the route says in words what that means, and nobody is misled about what they have.
 *
 * > FR-100, FR-107, INV-1, UI-04, UI-10, HW-02, PR-12, DC-06, FR-601
 */

import {
  allPages,
  asFileContent,
  boxWithin,
  checkFractionalBox,
  checkPageSelection,
  defineTool,
  derivedName,
  normalisedPages,
  stemOf,
  throwToolError,
  type FractionalBox,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument } from '../pdf-lib/single.js';

/** What cropping can be told. */
export interface CropPdfOptions {
  /**
   * Which pages to crop: a selection, or every page.
   *
   * `'all'` is a value for the reason it is one on rotate — FR-107 says "selected or all
   * pages", the one place that knows how many pages there are is inside the worker, and a
   * programmatic caller (FR-601) cropping a 4,000-page scan should not have to enumerate
   * four thousand indices to say so.
   */
  readonly pages: 'all' | readonly number[];
  /**
   * The part of each page to keep, as fractions of that page.
   *
   * The origin is the lower-left corner, matching PDF user space, so `bottomFraction` is a
   * distance up from the foot of the page rather than down from its head.
   */
  readonly box: FractionalBox;
}

/** Crop PDF. */
export const cropPdf: ToolModule<CropPdfOptions> = defineTool<CropPdfOptions>({
  id: 'crop-pdf',
  run: async (
    input: ToolInput,
    options: CropPdfOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    // The box is checked before the document is opened: a box no page can satisfy is wrong
    // whatever the document holds, and finding that out after parsing 200MB is a wait for
    // nothing (UI-10).
    const badBox = checkFractionalBox(options.box);
    if (badBox !== undefined) throwToolError(badBox);

    const { document, source, pageCount } = await openSingleDocument(input, ctx);

    const cropping =
      options.pages === 'all' ? allPages(pageCount) : normalisedPages(options.pages);

    const badSelection = checkPageSelection(cropping, pageCount);
    if (badSelection !== undefined) throwToolError(badSelection);

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: cropping.length,
    });

    try {
      for (const [index, pageIndex] of cropping.entries()) {
        ctx.signal.throwIfAborted();

        const page = document.getPage(pageIndex);
        // The page's own current box, which pdf-lib resolves to the media box where the page
        // has no crop box of its own. Measuring against this rather than against the media
        // box is what makes a second crop narrow a first one.
        const outer = page.getCropBox();
        const inner = boxWithin(outer, options.box);
        page.setCropBox(inner.x, inner.y, inner.width, inner.height);

        ctx.onProgress({
          determinacy: 'determinate',
          stage: 'process',
          completed: index + 1,
          total: cropping.length,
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
          suggestedName: derivedName(stemOf(source.name, source.format), ['cropped'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
