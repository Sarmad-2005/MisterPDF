/**
 * PDF to JPG — FR-112.
 *
 * Render each chosen page to a JPEG at a resolution the user picked. The whole body is
 * `runRasterTool` with a format: everything that is about rendering rather than about this
 * route lives in `../raster/`, shared with FR-113 (PDF to PNG).
 *
 * ## Why JPEG and PNG are two routes and one implementation
 *
 * See `../raster/tool.ts`. Briefly: INV-5 generates a route per registry entry and FR-113 is a
 * separate entry for keyword coverage, so the two routes exist regardless; given that, two
 * thin modules beat one module with a format option the interface would hide on both routes.
 *
 * ## The memory ceiling is this tool's defining constraint
 *
 * A 200-page document at 300 DPI is roughly 8.7 megapixels a page — some 1.7 gigapixels in
 * all — against HW-02's 512MB. The rasteriser keeps exactly one bitmap alive, but the encoded
 * output accumulates here, because `ToolOutput` carries every document a tool produces and a
 * tool holds its output until it returns. So the cost is projected before any page is drawn
 * and refused as `OutOfMemory` at `assemble` if it will not fit, and measured again against
 * the real total as pages arrive. The interface warns before the user presses the button;
 * this is what happens when they press it anyway.
 *
 * > FR-100, FR-112, INV-1, INV-5, HW-02, REL-03, UI-04, PR-06, DC-06, FR-601
 */

import {
  defineTool,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { type RasterEngine } from '../raster/render.js';
import { runRasterTool, type RasterToolOptions } from '../raster/tool.js';

/** What PDF to JPG takes. The shared shape: pages, resolution, and the output ceiling. */
export type PdfToJpgOptions = RasterToolOptions;

/** PDF to JPG. */
export const pdfToJpg: ToolModule<PdfToJpgOptions> = defineTool<PdfToJpgOptions>({
  id: 'pdf-to-jpg',
  run: async (input: ToolInput, options: PdfToJpgOptions, ctx: ToolContext): Promise<ToolOutput> =>
    runRasterTool(input, options, ctx, 'jpg'),
});

/**
 * The same tool with the rendering seam exposed, for tests.
 *
 * Not exported from the package: `index.ts` exports `pdfToJpg`, and a caller that could pass
 * its own renderer could pass one that uploads. The suite imports this module directly.
 */
export async function runPdfToJpg(
  input: ToolInput,
  options: PdfToJpgOptions,
  ctx: ToolContext,
  engine: RasterEngine = {},
): Promise<ToolOutput> {
  return runRasterTool(input, options, ctx, 'jpg', engine);
}
