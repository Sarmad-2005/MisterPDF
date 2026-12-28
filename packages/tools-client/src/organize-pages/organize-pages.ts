/**
 * Organize pages — FR-105.
 *
 * Put the document's pages in a new order. FR-105 says "reorder via a drag-and-drop thumbnail
 * grid", and the grid is the interface's half: a tool is `(buffers, options) => buffers`
 * (INV-1), so what arrives here is the arrangement the user settled on, and there is nothing
 * in this file that knows what a drag is.
 *
 * ## Why the order is an option here and is *not* one in merge
 *
 * Merge makes the same choice and carries no `order` option, which looks like an
 * inconsistency and is the opposite. Merge's user arranges *documents*, so the order is
 * expressible as the order of `input.documents` — one representation, in the one place that
 * has to be right. Organize's user arranges *pages inside one document*, and `ToolInput` has
 * no way to say that: there is one document and its pages arrive in the order the file has
 * them. So the arrangement has to be an option, because there is nowhere else for it to be.
 *
 * The rule both follow is the same one: the order lives in exactly one place. A second
 * representation is what disagrees with the first the moment anything is removed between them.
 *
 * ## Why the order must be a permutation, and not merely valid
 *
 * `checkPageOrder` requires every page exactly once, which is stronger than the check the
 * other three tools make. The reason is what the weaker check lets through: `[0, 0, 1]` over
 * a three-page document is in bounds and the right length, and it produces a finished PDF
 * with page 1 twice and page 3 missing — which looks right until the user counts. A tool that
 * silently loses a page of somebody's contract is worse than one that refuses to run.
 *
 * Reordering a document into the order it was already in is permitted and produces a copy of
 * itself, for the same reason merge accepts one document: a programmatic caller (FR-601)
 * should not have to diff before it can call.
 *
 * ## Why this is a copy rather than a rearrangement in place
 *
 * pdf-lib can move a page within a document, and doing so re-indexes everything after it —
 * the same trap `remove-pages.ts` describes at length. Building a new document from the
 * original's pages in the requested order reads every index against a document nobody is
 * modifying, so the arithmetic has nowhere to go wrong.
 *
 * > FR-100, FR-105, INV-1, UI-04, HW-02, PR-12, DC-06, FR-601
 */

import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  checkPageOrder,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument } from '../pdf-lib/single.js';

/** What organizing can be told. */
export interface OrganizePagesOptions {
  /**
   * The new arrangement: the document's page indices, in the order they should come out.
   *
   * A sequence, and the one page list in Batch A that is not normalised — sorting it would
   * destroy the only thing it says. `[2, 0, 1]` over three pages puts the last page first.
   */
  readonly order: readonly number[];
}

/** Organize pages. */
export const organizePages: ToolModule<OrganizePagesOptions> = defineTool<OrganizePagesOptions>({
  id: 'organize-pages',
  run: async (
    input: ToolInput,
    options: OrganizePagesOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const { document, source, pageCount } = await openSingleDocument(input, ctx);

    const { order } = options;
    const badOrder = checkPageOrder(order, pageCount);
    if (badOrder !== undefined) throwToolError(badOrder);

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: order.length,
    });

    const output = await PDFDocument.create();

    try {
      // `copyPages` returns the copies in the order the indices were given, so the
      // arrangement is expressed once — in the list handed to this call — rather than by
      // sorting afterwards.
      const pages = await output.copyPages(document, [...order]);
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
      completed: order.length,
      total: order.length,
    });

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(output, ctx);

    return {
      documents: [
        {
          suggestedName: derivedName(stemOf(source.name, source.format), ['organized'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
