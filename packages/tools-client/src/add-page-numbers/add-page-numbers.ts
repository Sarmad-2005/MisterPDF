/**
 * Add page numbers — FR-108.
 *
 * Stamp a number onto the chosen pages, at a position the user picked, starting from a value
 * they chose, in a format they chose. A tool is `(buffers, options) => buffers` (INV-1).
 *
 * ## The format is a template, not a closed union of four shapes
 *
 * "Page 3 of 10" contains two English words, and they end up **inside the user's document**.
 * A `format: 'page-n-of-total'` union would have put `'Page ' + n + ' of ' + total` in this
 * file, which bakes one language into every output file in the one place no translation can
 * reach — UI-11 is about the interface's own words and would not have caught it, because the
 * words would not be in the interface.
 *
 * So the tool takes a template with tokens and the interface builds it from the catalogue.
 * The four formats FR-108 asks for are four catalogue entries and four radio buttons, which
 * is the same interface with the words in the right place, and a programmatic caller
 * (FR-601) can stamp "Seite 3 von 10" without anybody's permission.
 *
 * ## Numbering counts the pages it stamps, not the pages of the document
 *
 * Stamp pages 5 to 12 with a starting value of 1 and page 5 gets "1". The alternative —
 * numbering by position in the document, so page 5 gets "5" — makes `startAt` meaningless,
 * since that is exactly what a starting value is for: a document whose first two pages are a
 * cover and a contents page, numbered from 1 at the third.
 *
 * `{total}` follows from the same decision. It is the highest number in the run,
 * `startAt + count - 1`, so starting at 5 over eight pages reads "5 of 12" and the last page
 * reads "12 of 12". `{pages}` is there for anybody who genuinely wants the document's own
 * length, which is a different question and gets a different token.
 *
 * ## Why this rebuilds nothing
 *
 * It edits in place, like rotation and crop. Drawing adds operators to a page's content
 * stream; it changes nothing about which pages the document has or in what order, so copying
 * into a fresh document would rewrite the page tree and lose outlines, form fields and
 * annotations to no purpose.
 *
 * > FR-100, FR-108, INV-1, UI-04, UI-10, UI-11, HW-02, PR-12, DC-06, FR-601
 */

import {
  allPages,
  asFileContent,
  checkOverlayPlacement,
  checkPageSelection,
  createError,
  defineTool,
  expandTokens,
  derivedName,
  normalisedPages,
  stemOf,
  throwToolError,
  type OverlayPlacement,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument } from '../pdf-lib/single.js';
import {
  checkDrawableText,
  checkFontSize,
  drawPlacedText,
  embedOverlayFont,
} from '../overlay/text.js';

/**
 * The largest starting value.
 *
 * Not arbitrary: beyond `Number.MAX_SAFE_INTEGER` a count stops being exact, and a value
 * this large is a caller's bug rather than a document with that many pages. It is checked so
 * that FR-601's callers get `invalid_input` rather than a document stamped with
 * `1e+21`.
 */
const START_BOUNDS = Object.freeze({ min: -1_000_000, max: 1_000_000 });

/** What numbering can be told. */
export interface AddPageNumbersOptions {
  /** Which pages to number: a selection, or every page. */
  readonly pages: 'all' | readonly number[];
  readonly placement: OverlayPlacement;
  /**
   * The number the first stamped page gets.
   *
   * FR-108's "starting value". Negative values are permitted and are not a mistake: a
   * document whose front matter is numbered separately may legitimately want the body to
   * start at 1 while the run begins earlier.
   */
  readonly startAt: number;
  /**
   * The text to stamp, with `{n}`, `{total}`, `{pages}` and `{date}` substituted.
   *
   * A template rather than a format name, for the reason in the module heading: the words
   * end up inside the user's document and must not be written here.
   */
  readonly template: string;
  readonly fontSizePt: number;
}

/** Add page numbers. */
export const addPageNumbers: ToolModule<AddPageNumbersOptions> =
  defineTool<AddPageNumbersOptions>({
    id: 'add-page-numbers',
    run: async (
      input: ToolInput,
      options: AddPageNumbersOptions,
      ctx: ToolContext,
    ): Promise<ToolOutput> => {
      // Everything that can be judged without the document is judged first, so a caller with
      // a bad placement is not made to wait for a 200MB parse to be told so (UI-10).
      const badPlacement = checkOverlayPlacement(options.placement);
      if (badPlacement !== undefined) throwToolError(badPlacement);

      if (
        !Number.isSafeInteger(options.startAt) ||
        options.startAt < START_BOUNDS.min ||
        options.startAt > START_BOUNDS.max
      ) {
        throwToolError(createError('InvalidInput', { expectation: 'numeric-value' }));
      }

      const badSize = checkFontSize(options.fontSizePt);
      if (badSize !== undefined) throwToolError(badSize);

      const { document, source, pageCount } = await openSingleDocument(input, ctx);

      const numbering =
        options.pages === 'all' ? allPages(pageCount) : normalisedPages(options.pages);

      const badSelection = checkPageSelection(numbering, pageCount);
      if (badSelection !== undefined) throwToolError(badSelection);

      const font = await embedOverlayFont(document, ctx);

      // The template is checked once, against the font, before any page is touched — so a
      // document is never half-stamped and a 500-page run does not produce the same message
      // five hundred times. See `checkDrawableText` for what it cannot draw and why.
      const badTemplate = checkDrawableText(font, options.template);
      if (badTemplate !== undefined) throwToolError(badTemplate);

      // The highest number in the run, which is what `{total}` stands for. See the heading:
      // it follows the stamped pages rather than the document's length, because that is what
      // makes a starting value mean anything.
      const total = options.startAt + numbering.length - 1;

      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: 0,
        total: numbering.length,
      });

      try {
        for (const [index, pageIndex] of numbering.entries()) {
          ctx.signal.throwIfAborted();

          const text = expandTokens(options.template, {
            n: options.startAt + index,
            total,
            pages: pageCount,
            // No clock: `ToolContext` is a progress callback and an abort signal, so a date
            // token in this tool's template expands to nothing it can know. The header and
            // footer tool is the one that takes a date, as an option, from whoever knows
            // what language the user is in.
            date: '',
          });

          const page = document.getPage(pageIndex);
          drawPlacedText(page, {
            text,
            font,
            fontSizePt: options.fontSizePt,
            placement: options.placement,
            // The crop box rather than the media box: it is the area a reader displays, so a
            // number anchored to the foot of a cropped page sits inside the visible page
            // rather than in the trimmed-away margin.
            box: page.getCropBox(),
          });

          ctx.onProgress({
            determinacy: 'determinate',
            stage: 'process',
            completed: index + 1,
            total: numbering.length,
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
            suggestedName: derivedName(stemOf(source.name, source.format), ['numbered'], 'pdf'),
            bytes: asFileContent(bytes),
            format: 'pdf',
          },
        ],
      };
    },
  });
