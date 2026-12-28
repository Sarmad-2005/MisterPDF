/**
 * The tool half of rendering pages to images — FR-112, FR-113.
 *
 * `render.ts` turns a document into bitmaps. This turns that into a `ToolModule`'s body: the
 * guards every tool owes its callers, the naming of the pieces, and the second budget check
 * against what was actually produced. PDF to JPG and PDF to PNG are each this function plus a
 * format and a registry entry.
 *
 * ## Why the two tools are not one tool with a format option
 *
 * Because the route is the product. FR-113 exists separately from FR-112 for keyword coverage
 * (two searches, two landing pages), and INV-5 generates a route per registry entry — so there
 * are two entries whatever happens underneath. Given two entries, the choice is two thin
 * modules over one shared body, or one module whose output format is a user option that the
 * interface then hides on both routes. The first is honest about what the user chose; the
 * second puts a control on the page that neither route wants.
 *
 * ## Naming
 *
 * `report.pdf` becomes `report-01.jpg`, `report-02.jpg`. The ordinal is the page's own number
 * in the document, not its position in the selection, because a user who exported pages 5 to 7
 * is looking for `report-05.jpg` and not `report-01.jpg`. Padded to the width of the document's
 * last page so a folder of them sorts correctly — the same reason split pads (D-10).
 *
 * > FR-100, FR-112, FR-113, INV-1, INV-5, HW-02, UI-04, PR-06, FR-601
 */

import {
  asFileContent,
  checkAcceptedFormats,
  checkDocumentCount,
  createError,
  derivedName,
  stemOf,
  throwToolError,
  type FormatId,
  type OutputDocument,
  type ToolContext,
  type ToolInput,
  type ToolOutput,
} from '@misterpdf/core';

import { checkDpi, type RasterFormat } from './dpi.js';
import { rasterisePages, type RasterEngine } from './render.js';

/** What both raster routes accept. The `accepted` list of the refusal, too — see split. */
const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['pdf']);

/**
 * JPEG quality, fixed rather than offered.
 *
 * FR-112 asks for a user-selected *resolution* and says nothing about quality, and the two
 * controls answer the same question — "how large and how good" — by different routes. Offering
 * both invites a combination that satisfies neither, and quality is the one a user cannot
 * judge without seeing the result. 0.9 is visually lossless for page content at any offered
 * DPI; `projectedOutputBytes` is calibrated against it, so changing it here without changing
 * the model there would make the budget projection wrong.
 */
const JPEG_QUALITY = 0.9; // config-exempt: encoder quality the size model in dpi.ts is fitted to

/** The options both raster tools take. Plain data, so it survives `postMessage` (DC-06). */
export interface RasterToolOptions {
  /** Which pages to render: a selection, or every page. */
  readonly pages: 'all' | readonly number[];
  /** Dots per inch. One of `DPI_CHOICES` on either route; any value in `DPI_BOUNDS` via FR-601. */
  readonly dpi: number;
  /**
   * The ceiling on the total bytes handed back, from `packages/config` (INV-4, DC-09).
   *
   * An option rather than a constant because `packages/core` is a leaf that cannot read
   * configuration, and a default here would be the hardcoded limit INV-4 forbids.
   */
  readonly maxOutputBytes: number;
  /**
   * The most images one run may produce, from `packages/config` too.
   *
   * The registry entry says `outputShape: 'many-documents'`, which is what tells the mount
   * this bound is needed at all (D-17) — the same correspondence `routes.test.ts` asserts.
   */
  readonly maxDocuments: number;
}

/**
 * Render the selected pages and return one image per page.
 *
 * `engine` is the seam `render.ts` documents, passed through so a test can drive the whole
 * tool — guards, naming and budget — without a canvas.
 */
export async function runRasterTool(
  input: ToolInput,
  options: RasterToolOptions,
  ctx: ToolContext,
  format: RasterFormat,
  engine: RasterEngine = {},
): Promise<ToolOutput> {
  const sources = input.documents;

  // Exactly one. The interface cannot offer more — intake on these routes replaces the
  // selection — but FR-601's callers can, and `invalid_input` is actionable where
  // `internal_error` is not.
  const wrongCount = checkDocumentCount(sources, { min: 1, max: 1 });
  if (wrongCount !== undefined) throwToolError(wrongCount);

  const wrongFormat = checkAcceptedFormats(sources, ACCEPTED_FORMATS);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);

  const source = sources[0];
  if (source === undefined) {
    throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));
  }

  // Before the file is parsed: a DPI outside the bounds is the user's typing, not the
  // document's fault, and checking it first means a bad value costs no parse at all.
  const wrongDpi = checkDpi(options.dpi);
  if (wrongDpi !== undefined) throwToolError(wrongDpi);

  const stem = stemOf(source.name, source.format);
  const produced: OutputDocument[] = [];

  // Filled on the first page, once the document's own page count is known. The pad width is
  // the document's, not the selection's, so pages 9 and 10 of a 12-page document come back as
  // `-09` and `-10` rather than `-9` and `-10`.
  let padWidth = 1;

  await rasterisePages(
    {
      bytes: source.bytes,
      pages: options.pages,
      dpi: options.dpi,
      format,
      quality: JPEG_QUALITY,
      maxOutputBytes: options.maxOutputBytes,
      maxDocuments: options.maxDocuments,
    },
    ctx,
    (page) => {
      padWidth = Math.max(padWidth, String(page.pageCount).length);
      produced.push({
        suggestedName: derivedName(stem, [String(page.index + 1).padStart(padWidth, '0')], format),
        bytes: asFileContent(page.bytes),
        format,
      });
    },
    engine,
  );

  return { documents: produced };
}
