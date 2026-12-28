/**
 * Remove pages — FR-103.
 *
 * Delete the pages the user chose. A tool is `(buffers, options) => buffers` (INV-1), so the
 * choice arrives as a list of page indices and there is nothing here that knows what a
 * thumbnail is.
 *
 * ## Removal is expressed as keeping the complement
 *
 * This is the whole design and it is worth stating plainly, because the obvious
 * implementation is wrong in a way that passes a casual test. `document.removePage(index)`
 * re-indexes the document underneath you: remove page 4 and the old page 5 becomes page 4, so
 * removing `[3, 5]` in order removes the fourth page and then the *seventh*. Looping
 * backwards fixes that particular bug and leaves the next person to rediscover why the loop
 * runs backwards.
 *
 * So nothing is removed. A new document is built from the pages that were *not* chosen —
 * `complementOf` in `packages/core` — copied in ascending order. The index arithmetic has no
 * place to go wrong because there is none: every index is read against the original document,
 * which is not being modified.
 *
 * It also costs nothing. pdf-lib's `removePage` edits the page tree of a document it has
 * already parsed, and `copyPages` copies page objects between documents; for a tool whose
 * output is written out in full either way, the two are the same work.
 *
 * ## Why removing every page is refused
 *
 * A PDF with no pages is a file no reader will open, and a user who selected all of them has
 * either misunderstood the tool or mis-clicked select-all. `InvalidInput{page-selection}`
 * tells them to change their selection, which is the honest answer; returning an empty
 * document would be obeying a request nobody meant to make.
 *
 * ## Determinacy
 *
 * The page count is known after the load and before any copying, so progress through the
 * copy is determinate (UI-04). Loading is one opaque call and writing is another, so both of
 * those are indeterminate — honest, and better than a bar that sits at 95%.
 *
 * > FR-100, FR-103, INV-1, UI-04, HW-02, PR-12, DC-06, FR-601
 */

import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  checkPageSelection,
  complementOf,
  createError,
  defineTool,
  derivedName,
  normalisedPages,
  throwToolError,
  stemOf,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument } from '../pdf-lib/single.js';

/** What removing can be told. */
export interface RemovePagesOptions {
  /**
   * The pages to delete, zero-based.
   *
   * A set rather than a sequence: order carries no meaning here, which is why it is
   * normalised before use. Repeats are not a mistake worth refusing — a programmatic caller
   * assembling a selection from two overlapping ranges (FR-601) produces them, and deleting a
   * page twice is deleting it once.
   */
  readonly pages: readonly number[];
}

/** Remove pages. */
export const removePages: ToolModule<RemovePagesOptions> = defineTool<RemovePagesOptions>({
  id: 'remove-pages',
  run: async (
    input: ToolInput,
    options: RemovePagesOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const { document, source, pageCount } = await openSingleDocument(input, ctx);

    const chosen = normalisedPages(options.pages);
    const badSelection = checkPageSelection(chosen, pageCount);
    if (badSelection !== undefined) throwToolError(badSelection);

    const kept = complementOf(chosen, pageCount);
    if (kept.length === 0) {
      // Every page chosen. See the heading: an empty PDF is a file no reader opens, and the
      // user is owed the instruction rather than the artefact.
      throwToolError(createError('InvalidInput', { expectation: 'page-selection' }));
    }

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: kept.length,
    });

    const output = await PDFDocument.create();

    try {
      // One `copyPages` call rather than one per page. pdf-lib resolves shared resources —
      // fonts, images, the objects several pages point at — once per call, so copying page by
      // page would duplicate an embedded font per page and produce a document larger than the
      // one it came from.
      const pages = await output.copyPages(document, [...kept]);
      for (const page of pages) {
        ctx.signal.throwIfAborted();
        output.addPage(page);
      }
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
    }

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: kept.length,
      total: kept.length,
    });

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(output, ctx);

    return {
      documents: [
        {
          suggestedName: derivedName(stemOf(source.name, source.format), ['pages-removed'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
