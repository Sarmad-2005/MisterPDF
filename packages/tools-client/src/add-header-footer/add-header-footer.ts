/**
 * Add header and footer — FR-110.
 *
 * Draw one or two bands of text onto the chosen pages: a line at the top, a line at the
 * bottom, or both, each with its own position, size and template. A tool is
 * `(buffers, options) => buffers` (INV-1).
 *
 * ## A band, not a header and a footer
 *
 * The options carry a list of bands rather than a `header` and a `footer` field, because a
 * header and a footer differ in exactly one thing — where the placement puts them — and
 * nothing in this file would ever read the distinction. Two fields would have meant two
 * near-identical code paths kept in step by hand, and `header: undefined` for the common
 * case of a footer alone.
 *
 * What the interface shows is still a header and a footer: two positioners, one defaulting
 * to the top of the page and one to the bottom, each contributing a band. The naming lives
 * where the naming is read.
 *
 * The list is bounded at two, because FR-110 is a header and a footer. A third band is a
 * different requirement and would arrive with its own interface; the bound is stated rather
 * than left off so that "no ceiling" is not what an omission means — the same reason
 * `maximumDocuments` on a registry entry is `number | 'unbounded'` rather than optional.
 * At least one is required: a run with no bands rewrites the file and changes nothing, which
 * is a button that appears to work.
 *
 * ## Tokens, and why the date is an option
 *
 * "configurable text with page-number and date tokens" is FR-110's whole sentence.
 * `{n}`, `{total}`, `{pages}` and `{date}` are substituted per page by `expandTokens`, and
 * the words around them come from the caller — "Page 3 of 10" contains two English words
 * that end up *inside the user's document*, where no translation can reach them (UI-11).
 *
 * The date arrives already formatted, as a plain string. `ToolContext` is a progress
 * callback and an abort signal, so this tool has no clock; and if it had one it could not
 * format a date in the user's language, because it does not know what that is and
 * `PlainOptions` rejects a `Date` in any case (it has methods). So whoever knows — the
 * island, or an API caller — formats it and passes the text. A tool that invented
 * `new Date().toLocaleDateString()` would have put one locale inside every output file.
 *
 * ## Why this rebuilds nothing
 *
 * It edits in place, like rotation, crop, page numbers and watermarks. Drawing adds
 * operators to a page's content stream; it changes nothing about which pages the document
 * has or in what order, so copying into a fresh document would rewrite the page tree and
 * lose outlines, form fields and annotations to no purpose.
 *
 * > FR-100, FR-110, INV-1, UI-04, UI-10, UI-11, HW-02, PR-12, DC-06, FR-601
 */

import {
  allPages,
  asFileContent,
  checkOverlayPlacement,
  checkPageSelection,
  createError,
  defineTool,
  derivedName,
  expandTokens,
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
import { checkStartValue, tokenValuesFor } from '../overlay/numbering.js';

/**
 * How many bands a run may carry.
 *
 * A header and a footer, which is what FR-110 asks for. See the module heading for why the
 * ceiling is written down rather than left to mean "any number".
 */
export const BAND_BOUNDS = Object.freeze({ min: 1, max: 2 }); // config-exempt: FR-110's scope, not a setting

/** One line of text, and where it goes. */
export interface HeaderFooterBand {
  /**
   * The text to draw, with `{n}`, `{total}`, `{pages}` and `{date}` substituted.
   *
   * A template rather than a format name, for the reason in the module heading: the words
   * end up inside the user's document and must not be written in this package.
   */
  readonly template: string;
  readonly placement: OverlayPlacement;
  readonly fontSizePt: number;
}

/** What a header and footer run can be told. */
export interface AddHeaderFooterOptions {
  /** Which pages to stamp: a selection, or every page. */
  readonly pages: 'all' | readonly number[];
  /** One or two bands. Their placements are what makes one a header and the other a footer. */
  readonly bands: readonly HeaderFooterBand[];
  /**
   * The value `{n}` takes on the first stamped page.
   *
   * The same starting value FR-108 has, and for the same reason — a footer reading
   * "Page 1 of 8" on the third page of a document with a cover and a contents page. What it
   * means for the rest of the run is in `../overlay/numbering.ts`.
   */
  readonly startAt: number;
  /**
   * What `{date}` expands to, already formatted.
   *
   * Empty is valid and means a template with no `{date}` in it, which is most of them.
   */
  readonly date: string;
}

/** Add a header and a footer. */
export const addHeaderFooter: ToolModule<AddHeaderFooterOptions> =
  defineTool<AddHeaderFooterOptions>({
    id: 'add-header-footer',
    run: async (
      input: ToolInput,
      options: AddHeaderFooterOptions,
      ctx: ToolContext,
    ): Promise<ToolOutput> => {
      // Everything judgeable without the document is judged first, so a caller with a bad
      // placement is not made to wait for a 200MB parse to be told so (UI-10).
      // `numeric-value`, which renders as "number", because what is wrong is how many bands
      // there are. The interface cannot produce this — it offers two and sends the ones that
      // are switched on — so it exists for a programmatic caller (FR-601), who gets
      // `invalid_input` and can act on it rather than `internal_error` and cannot.
      if (options.bands.length < BAND_BOUNDS.min || options.bands.length > BAND_BOUNDS.max) {
        throwToolError(createError('InvalidInput', { expectation: 'numeric-value' }));
      }

      for (const band of options.bands) {
        const badPlacement = checkOverlayPlacement(band.placement);
        if (badPlacement !== undefined) throwToolError(badPlacement);

        const badSize = checkFontSize(band.fontSizePt);
        if (badSize !== undefined) throwToolError(badSize);
      }

      const badStart = checkStartValue(options.startAt);
      if (badStart !== undefined) throwToolError(badStart);

      const { document, source, pageCount } = await openSingleDocument(input, ctx);

      const stamping =
        options.pages === 'all' ? allPages(pageCount) : normalisedPages(options.pages);

      const badSelection = checkPageSelection(stamping, pageCount);
      if (badSelection !== undefined) throwToolError(badSelection);

      const font = await embedOverlayFont(document, ctx);

      // The templates and the date are checked once, before any page is touched, so a
      // document is never half-stamped and a 500-page run does not produce the same message
      // five hundred times.
      //
      // Checking them separately rather than checking what is drawn is sound because the
      // only thing substitution introduces is digits and a minus sign, all of which WinAnsi
      // covers: a drawable template with a drawable date expands to drawable text. The date
      // is checked even when no template mentions it, because refusing text the user typed
      // is the right answer whether or not this run happens to draw it (UI-10).
      for (const band of options.bands) {
        const badTemplate = checkDrawableText(font, band.template);
        if (badTemplate !== undefined) throwToolError(badTemplate);
      }
      const badDate = checkDrawableText(font, options.date);
      if (badDate !== undefined) throwToolError(badDate);

      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: 0,
        total: stamping.length,
      });

      try {
        for (const [index, pageIndex] of stamping.entries()) {
          ctx.signal.throwIfAborted();

          const values = tokenValuesFor({
            startAt: options.startAt,
            index,
            count: stamping.length,
            pageCount,
            date: options.date,
          });

          const page = document.getPage(pageIndex);
          // The crop box rather than the media box: it is the area a reader displays, so a
          // footer anchored to the foot of a cropped page sits inside the visible page
          // rather than in the trimmed-away margin.
          const box = page.getCropBox();

          for (const band of options.bands) {
            drawPlacedText(page, {
              text: expandTokens(band.template, values),
              font,
              fontSizePt: band.fontSizePt,
              placement: band.placement,
              box,
            });
          }

          ctx.onProgress({
            determinacy: 'determinate',
            stage: 'process',
            completed: index + 1,
            total: stamping.length,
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
              ['header-footer'],
              'pdf',
            ),
            bytes: asFileContent(bytes),
            format: 'pdf',
          },
        ],
      };
    },
  });
