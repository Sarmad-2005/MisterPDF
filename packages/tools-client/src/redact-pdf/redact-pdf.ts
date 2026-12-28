/**
 * Redact PDF — FR-122. Safety-critical.
 *
 * Drawing an opaque rectangle over text removes nothing: the text is still in the content
 * stream, and copy-paste or any text extractor returns it. People redact identity documents,
 * bank statements and contracts with this tool, so an overlay is not a weaker option here; it
 * is a data breach with a progress bar. FR-122 forbids it, and so does this module's shape —
 * there is no code path that keeps a redacted page's original content.
 *
 * ## What it does instead
 *
 * Every page with at least one region is rendered by pdf.js to a bitmap, the regions are
 * painted solid black *into the bitmap* before it is encoded (`raster/canvas.ts`), and the page
 * is rebuilt around that picture:
 *
 *   1. The page dictionary is emptied to `/Type` and `/Parent` — its content, resources,
 *      annotations, thumbnail, metadata and actions all go (`strip.ts`).
 *   2. The picture becomes the page's only content, on a media box the size of the page as it
 *      was shown, with no rotation and no inherited boxes left to apply.
 *   3. Form fields that lived only on redacted pages, the XFA packet and the structure tree
 *      are removed, because each holds a second copy of page text (`strip.ts`).
 *   4. Every object nothing refers to any more is deleted (`pdf-lib/sweep.ts`). Without this
 *      step pdf-lib writes the old content stream back out, unreferenced and readable — which
 *      is the failure the acceptance test's raw-byte search exists to catch.
 *
 * Pages without a region are not touched: their text stays selectable, and their objects stay
 * as they were.
 *
 * ## Why the whole page, and not only the marked region
 *
 * Because a region-only redaction has to delete the right glyphs from the content stream and
 * keep the rest, and that means interpreting the stream — text matrices, fonts, form XObjects
 * nested in form XObjects, inline images, clipping, text drawn in invisible render mode by OCR
 * software. Every one of those is a way to miss something, and a miss here is silent: the page
 * looks redacted and the text is in the file. Rasterising the page removes all of it by
 * construction, at the cost of the page's selectable text. That trade was put to the project
 * owner before this was built and accepted.
 *
 * ## Why 200 DPI
 *
 * Legibility of what is *left*. A redacted bank statement is still a statement the recipient
 * has to read, and small print at 150 DPI is soft. 200 keeps eight-point text crisp at a size
 * the HW-02 budget comfortably holds; the budget is still checked, against the projection and
 * then against what is actually produced.
 *
 * > FR-122, FR-100, FR-800, FR-801, FR-802, INV-1, INV-6, HW-02
 */

import {
  asFileContent,
  createError,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  ToolErrorException,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';
import {
  concatTransformationMatrix,
  drawObject,
  PDFName,
  PDFNumber,
  popGraphicsState,
  pushGraphicsState,
  type PDFDocument,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib';

import { technologyOf } from '../acroform/fields.js';
import { saveDocument } from '../pdf-lib/document.js';
import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { openSingleDocument, PDF_ONLY } from '../pdf-lib/single.js';
import { sweepUnreachable } from '../pdf-lib/sweep.js';
import { rasterisePages, type RasterEngine, type RasterisedPage } from '../raster/render.js';
import { checkRegions, regionsByPage, type RedactionRegion } from './regions.js';
import {
  annotationRefsOf,
  dropFieldsOn,
  dropStructureTree,
  dropXfa,
  emptyPage,
} from './strip.js';

export type { RedactionRegion } from './regions.js';

/** What Redact takes. Plain data, so it survives `postMessage` (DC-06). */
export interface RedactPdfOptions {
  /** The areas to remove. At least one. */
  readonly regions: readonly RedactionRegion[];
  /**
   * The ceiling on the rendered pages' total size, from `packages/config` (INV-4, D-17).
   *
   * Rendering is the one step whose cost the user's choice decides — every marked page is a
   * bitmap — so the bound the raster tools take applies here for the same reason.
   */
  readonly maxOutputBytes: number;
}

/** See the heading. */
const REDACTION_DPI = 200; // config-exempt: legibility of the remaining text, argued above

/**
 * JPEG quality for a redacted page.
 *
 * The figure the raster size model is fitted to (`raster/tool.ts`), so the budget projection
 * holds. JPEG rather than PNG because a page with a photograph or a scan on it — the common
 * case for an identity document — is several times larger as PNG.
 */
const REDACTION_QUALITY = 0.9; // config-exempt: encoder quality the size model in dpi.ts is fitted to

/** Degrees in a quarter turn; `/Rotate` is always a multiple of it. */
const QUARTER_TURN = 90; // config-exempt: ISO 32000-1 §7.7.3.3

/** The resource name the picture is drawn by. Says nothing about the document. */
const PICTURE = PDFName.of('Redacted');

/**
 * Rebuild one page around its rendered picture.
 *
 * The media box is the page as it was shown, in points: its crop box, turned by its rotation,
 * which is the frame pdf.js rendered. Read from the page rather than from the picture, whose
 * pixel size is rounded and would shrink every redacted page by a fraction of a point.
 * Rotation and crop box are then set explicitly rather than left absent, because both are
 * inheritable and an ancestor's would otherwise apply to the new page.
 */
async function rebuildAsPicture(
  document: PDFDocument,
  page: PDFPage,
  picture: RasterisedPage,
): Promise<void> {
  const crop = page.getCropBox();
  const quarterTurned = Math.abs(page.getRotation().angle / QUARTER_TURN) % 2 === 1;
  const widthPt = quarterTurned ? crop.height : crop.width;
  const heightPt = quarterTurned ? crop.width : crop.height;

  const image = await document.embedJpg(picture.bytes);
  // Embedded now rather than at save, so the image object exists before the sweep runs.
  await image.embed();

  const content = document.context.register(
    document.context.contentStream([
      pushGraphicsState(),
      concatTransformationMatrix(widthPt, 0, 0, heightPt, 0, 0),
      drawObject(PICTURE),
      popGraphicsState(),
    ]),
  );

  emptyPage(page);
  const box = document.context.obj([0, 0, widthPt, heightPt]);
  page.node.set(PDFName.of('MediaBox'), box);
  page.node.set(PDFName.of('CropBox'), document.context.obj([0, 0, widthPt, heightPt]));
  page.node.set(PDFName.of('Rotate'), PDFNumber.of(0));
  page.node.set(
    PDFName.of('Resources'),
    document.context.obj({ XObject: { [PICTURE.decodeText()]: image.ref } }),
  );
  page.node.set(PDFName.of('Contents'), content);
}

/** Remove what the regions mark. `engine` is the rasteriser's seam, for tests. */
export async function runRedactPdf(
  input: ToolInput,
  options: RedactPdfOptions,
  ctx: ToolContext,
  engine: RasterEngine = {},
): Promise<ToolOutput> {
  const { document, source, pageCount } = await openSingleDocument(input, ctx);

  // A pure XFA form draws its pages from the XFA packet, and its static content is a
  // placeholder. Redacting the placeholder would leave the real content in the packet — and
  // removing the packet would destroy the document. Neither is a redaction.
  if (technologyOf(document) === 'xfa') {
    throwToolError(
      createError('UnsupportedFormat', { detected: 'pdf', accepted: PDF_ONLY, feature: 'xfa-form' }),
    );
  }

  const wrongRegions = checkRegions(options.regions, pageCount);
  if (wrongRegions !== undefined) throwToolError(wrongRegions);

  const covers = regionsByPage(options.regions);
  const affected = [...covers.keys()];

  const rendered = new Map<number, RasterisedPage>();
  await rasterisePages(
    {
      bytes: source.bytes,
      pages: affected,
      dpi: REDACTION_DPI,
      format: 'jpg',
      quality: REDACTION_QUALITY,
      maxOutputBytes: options.maxOutputBytes,
      maxDocuments: affected.length,
      covers,
    },
    ctx,
    (page) => {
      rendered.set(page.index, page);
    },
    engine,
  );

  ctx.signal.throwIfAborted();
  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });

  try {
    const removedAnnotations = new Set<PDFRef>();
    for (const index of affected) {
      ctx.signal.throwIfAborted();
      const picture = rendered.get(index);
      // Every affected page was rendered or `rasterisePages` refused. Reaching this would be a
      // page redacted with nothing to show for it, so it is a failure, never a skip.
      if (picture === undefined) throwToolError(createError('Internal', {}));
      const page = document.getPage(index);
      for (const ref of annotationRefsOf(page)) removedAnnotations.add(ref);
      await rebuildAsPicture(document, page, picture);
    }

    dropFieldsOn(document, removedAnnotations);
    dropXfa(document);
    dropStructureTree(document);
    // Last change to the graph, then the sweep: see the heading, step 4.
    sweepUnreachable(document);
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    if (thrown instanceof ToolErrorException) throwToolError(thrown.error);
    throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
  }

  const bytes = await saveDocument(document, ctx);
  return {
    documents: [
      {
        suggestedName: derivedName(stemOf(source.name, source.format), ['redacted'], 'pdf'),
        bytes: asFileContent(bytes),
        format: 'pdf',
      },
    ],
  };
}

/** Redact PDF. */
export const redactPdf: ToolModule<RedactPdfOptions> = defineTool<RedactPdfOptions>({
  id: 'redact-pdf',
  run: async (input: ToolInput, options: RedactPdfOptions, ctx: ToolContext): Promise<ToolOutput> =>
    runRedactPdf(input, options, ctx),
});
