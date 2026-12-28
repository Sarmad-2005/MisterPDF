/**
 * Extract pages — FR-104.
 *
 * Output the chosen pages as one PDF, or as one PDF per page. A tool is
 * `(buffers, options) => buffers` (INV-1): which pages, and which of the two shapes, both
 * arrive as options.
 *
 * ## Why the options are a union rather than a flag and some fields
 *
 * Because the two shapes need different things and a flag would let a caller ask for the
 * wrong combination. `output: 'single'` produces one document and has no delivery question
 * and no count to bound; `output: 'separate'` produces as many documents as there are chosen
 * pages, so it needs both — a ceiling, because a 4,000-page selection is 4,000 documents held
 * at once (HW-02), and a delivery choice, because a browser that prompts once per file is
 * unusable past a handful. Split's options are a union for exactly this reason and the
 * duplication report records it as the thing not to abstract away.
 *
 * ## How this differs from Remove pages, which is the other half of the same gesture
 *
 * They are complements — extracting `[1, 4]` from a ten-page document and removing the other
 * eight produce the same two pages — and they are separate tools because people search for
 * them separately (DC-02), which is the whole of the route strategy. In code the difference
 * is one line: remove copies `complementOf(chosen)`, extract copies `chosen`. That they share
 * `openSingleDocument`, the selection check, the naming and the packer, and differ in which
 * list they hand to `copyPages`, is the shape the kernel was built for.
 *
 * ## The delivery choice is the tool's, not the interface's
 *
 * `delivery: 'archive'` makes the tool return one ZIP instead of many PDFs, which changes the
 * *output* rather than how it is presented — so it is an option, and a programmatic caller
 * (FR-601) asks for it the same way the route does. See `../packing/archive.ts`.
 *
 * > FR-100, FR-104, INV-1, UI-04, UI-05, HW-02, PR-12, DC-06, FR-601
 */

import { PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  checkPageSelection,
  createError,
  defineTool,
  derivedName,
  normalisedPages,
  stemOf,
  throwToolError,
  type OutputDocument,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument, type SingleDocument } from '../pdf-lib/single.js';
import { packArchiveOrRefuse } from '../packing/archive.js';

/**
 * How several extracted pages come back.
 *
 * Deliberately not shared with split's identical two-member union. The duplication report is
 * explicit that a shape is extracted when a second tool proves it rather than when two of them
 * happen to agree, and what these two share is a *word*, not a decision: a later page tool may
 * well offer a third delivery and would then be widening a union two other tools are using.
 */
export type ExtractDelivery = 'files' | 'archive';

/** What extracting can be told. */
export type ExtractPagesOptions =
  | {
      /** One PDF holding the chosen pages, in document order. */
      readonly output: 'single';
      readonly pages: readonly number[];
    }
  | {
      /** One PDF per chosen page. */
      readonly output: 'separate';
      readonly pages: readonly number[];
      readonly delivery: ExtractDelivery;
      /**
       * The most documents one run may produce (INV-4, HW-02, DC-09).
       *
       * Configuration rather than a constant, and checked against the *selection* rather
       * than against the document: extracting 30 pages out of 4,000 is 30 documents, and the
       * ceiling is about what is held in memory at once, not about how long the input was.
       */
      readonly maxDocuments: number;
    };

/** The pages, as a set, whichever shape was asked for. */
function chosenPages(options: ExtractPagesOptions): readonly number[] {
  return normalisedPages(options.pages);
}

/**
 * Copy one run of pages into a new document.
 *
 * One `copyPages` call per output document rather than one per page: pdf-lib resolves shared
 * resources once per call, so copying page by page embeds a font per page and returns a
 * document larger than the one it came from.
 */
async function documentOf(
  opened: SingleDocument,
  pages: readonly number[],
  ctx: ToolContext,
): Promise<Uint8Array> {
  const output = await PDFDocument.create();
  try {
    const copied = await output.copyPages(opened.document, [...pages]);
    for (const page of copied) {
      ctx.signal.throwIfAborted();
      output.addPage(page);
    }
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
  }
  return saveDocument(output, ctx);
}

/** Extract pages. */
export const extractPages: ToolModule<ExtractPagesOptions> = defineTool<ExtractPagesOptions>({
  id: 'extract-pages',
  run: async (
    input: ToolInput,
    options: ExtractPagesOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const opened = await openSingleDocument(input, ctx);
    const { source, pageCount } = opened;

    const chosen = chosenPages(options);
    const badSelection = checkPageSelection(chosen, pageCount);
    if (badSelection !== undefined) throwToolError(badSelection);

    const stem = stemOf(source.name, source.format);

    if (options.output === 'single') {
      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: 0,
        total: chosen.length,
      });
      const bytes = await documentOf(opened, chosen, ctx);
      return {
        documents: [
          {
            suggestedName: derivedName(stem, ['extracted'], 'pdf'),
            bytes: asFileContent(bytes),
            format: 'pdf',
          },
        ],
      };
    }

    // More documents than the device is budgeted to hold. Refused before any of them is built
    // rather than after: a run that fails on the last page has already spent the memory.
    if (chosen.length > options.maxDocuments) {
      throwToolError(createError('InvalidInput', { expectation: 'page-selection' }));
    }

    const pieces: OutputDocument[] = [];
    for (const [index, page] of chosen.entries()) {
      ctx.signal.throwIfAborted();
      ctx.onProgress({
        determinacy: 'determinate',
        stage: 'process',
        completed: index,
        total: chosen.length,
      });

      const bytes = await documentOf(opened, [page], ctx);
      pieces.push({
        // The page's own number, as the user counts it, so the pieces sort back into page
        // order in a downloads folder. `page-3` rather than `3`, because a bare number at the
        // end of a file name reads as a copy counter.
        suggestedName: derivedName(stem, ['page', String(page + 1)], 'pdf'),
        bytes: asFileContent(bytes),
        format: 'pdf',
      });
    }

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: chosen.length,
      total: chosen.length,
    });

    if (options.delivery === 'files') return { documents: pieces };

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    return {
      documents: [
        {
          suggestedName: derivedName(stem, ['extracted'], 'zip'),
          bytes: await packArchiveOrRefuse(pieces),
          format: 'zip',
        },
      ],
    };
  },
});
