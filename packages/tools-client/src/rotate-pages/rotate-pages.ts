/**
 * Rotate PDF — FR-106.
 *
 * Turn the chosen pages, or all of them, in 90-degree increments. A tool is
 * `(buffers, options) => buffers` (INV-1).
 *
 * ## The one tool in Batch A that edits rather than rebuilds
 *
 * Remove, extract and organize all build a new document and copy pages into it, because all
 * three change *which* pages the document has or in what order — and doing that in place
 * re-indexes the document underneath the loop. Rotation changes neither. Every page stays
 * where it is and one entry in its dictionary changes, so this edits the document it loaded
 * and writes it back out.
 *
 * That is not a stylistic difference. Copying pages into a fresh document rewrites the page
 * tree and re-resolves shared resources, which for a tool that changes nothing structural is
 * work with a cost and no benefit: a 200MB scanned document would be rebuilt in full to turn
 * one page round. Editing in place also preserves everything a copy does not carry — document
 * metadata, outlines, form fields, annotations — which for the other three is unavoidable and
 * here would be a loss with no reason behind it.
 *
 * ## Rotation is relative, and that is the whole decision
 *
 * A page already has a rotation, set by whatever produced it: scanners write landscape pages
 * as portrait pages turned 90°, which is why so many scanned PDFs open sideways. So the
 * quarter-turns asked for are *added* to what the page already had, rather than replacing it.
 * Setting absolute rotation would mean "rotate 90°" un-rotates a page that was already at
 * 270° — the user presses the turn-right button and the page turns left, which is the single
 * most confusing thing this tool could do.
 *
 * pdf-lib's `setRotation` is absolute, so the addition happens here: read `getRotation`, add,
 * normalise into `[0, 360)`. The normalisation matters because the PDF specification requires
 * `/Rotate` to be a multiple of 90, and some readers refuse a negative or out-of-range value
 * rather than normalising it themselves (ISO 32000-1, 7.7.3.3).
 *
 * ## Why quarter turns rather than degrees
 *
 * FR-106 says 90-degree increments, and a `degrees: number` option would admit 45 — which
 * cannot be expressed in a PDF page dictionary at all, so it would have to be validated back
 * down to the four values the format permits. A union of the three meaningful turns says the
 * same thing in the type, and a caller cannot ask for something the format cannot hold.
 * There is no `0`: a rotation of nothing is not an operation, and a route whose action did
 * nothing would be a bug report.
 *
 * > FR-100, FR-106, INV-1, UI-04, HW-02, PR-12, DC-06, FR-601
 */

import { degrees } from 'pdf-lib';
import {
  allPages,
  asFileContent,
  checkPageSelection,
  defineTool,
  derivedName,
  normalisedPages,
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

/**
 * How far to turn, in quarter turns clockwise.
 *
 * Three values, because those are the three that do something. 1 is 90° right, 2 is upside
 * down, 3 is 90° left — which is how the interface should label them, since nobody thinks in
 * quarter turns and everybody recognises "turn left".
 */
export type QuarterTurns = 1 | 2 | 3;

/** Degrees in a quarter turn. Fixed by the page dictionary, not a tunable value. */
const DEGREES_PER_TURN = 90; // config-exempt: /Rotate increment, ISO 32000-1 7.7.3.3
const FULL_TURN = 360; // config-exempt: /Rotate wraps at a full turn, ISO 32000-1 7.7.3.3

/** What rotating can be told. */
export interface RotatePagesOptions {
  /**
   * Which pages to turn: a selection, or every page.
   *
   * `'all'` is a value rather than an empty selection meaning everything, and rather than
   * something the caller expands itself. A caller turning a 4,000-page scan the right way up
   * should say so in one word, and FR-601's callers would otherwise have to enumerate four
   * thousand indices to express the commonest use of this tool. An empty list stays what it
   * is everywhere else in Batch A — a selection the user has not made yet, which is refused.
   */
  readonly pages: 'all' | readonly number[];
  readonly quarterTurns: QuarterTurns;
}

/** Rotate PDF. */
export const rotatePages: ToolModule<RotatePagesOptions> = defineTool<RotatePagesOptions>({
  id: 'rotate-pages',
  run: async (
    input: ToolInput,
    options: RotatePagesOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const { document, source, pageCount } = await openSingleDocument(input, ctx);

    // `'all'` is expanded here rather than by the caller, which is the point of having it:
    // the one place that knows how many pages the document has is this side of the worker
    // boundary. A document with no pages expands to an empty list and meets the same refusal
    // an empty selection does, which is the right answer for both.
    const turning =
      options.pages === 'all' ? allPages(pageCount) : normalisedPages(options.pages);

    const badSelection = checkPageSelection(turning, pageCount);
    if (badSelection !== undefined) throwToolError(badSelection);

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: turning.length,
    });

    const added = options.quarterTurns * DEGREES_PER_TURN;

    try {
      for (const [index, pageIndex] of turning.entries()) {
        ctx.signal.throwIfAborted();

        const page = document.getPage(pageIndex);
        // Relative, not absolute. See the heading: a scanned page is often already at 90°,
        // and replacing its rotation would turn the user's page the wrong way.
        const current = page.getRotation().angle;
        page.setRotation(degrees(normaliseAngle(current + added)));

        ctx.onProgress({
          determinacy: 'determinate',
          stage: 'process',
          completed: index + 1,
          total: turning.length,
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
          suggestedName: derivedName(stemOf(source.name, source.format), ['rotated'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});

/**
 * An angle inside `[0, 360)`.
 *
 * `%` alone is not enough: in JavaScript `-90 % 360` is `-90`, and a page whose existing
 * rotation was already negative — which the specification permits a producer to write —
 * would come out negative too. Some readers refuse such a value rather than normalising it,
 * so the document would open sideways in exactly the readers the user is likely to have.
 */
function normaliseAngle(angle: number): number {
  return ((angle % FULL_TURN) + FULL_TURN) % FULL_TURN;
}
