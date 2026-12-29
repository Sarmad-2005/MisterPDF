/**
 * Scan to PDF — FR-126, HW-01, UI-03.
 *
 * Photographs of pages in, one PDF out, each picture cut down to the sheet and squared up first.
 * The camera is the route's business, not the tool's: by the time anything reaches here a capture
 * is a JPEG like any other, which is what lets the same tool serve a phone's camera, a photo
 * uploaded where the camera was refused (HW-01's fallback), and the programmatic interface
 * (FR-601), without knowing which it was.
 *
 * For each picture, in the order given:
 *
 *   1. Decode it upright (`pixels.ts` — EXIF orientation applied).
 *   2. If asked to straighten, find the sheet (`edges.ts`) and cut it out square (`warp.ts`). A
 *      picture with no believable sheet in it is kept whole rather than refused: a page that
 *      fills the frame is the commonest reason, and the user can see the result and retake.
 *   3. Encode it as a JPEG and place it on its own page.
 *
 * ## The page
 *
 * A4, Letter, or the picture's own shape — the same three JPG to PDF offers, from the same
 * `pageSizeFor`, so the two routes cannot disagree about what "A4" means. On a sheet, each page
 * turns to match its picture: a landscape receipt is not shrunk onto a portrait page. No margin:
 * a scan is the page.
 *
 * ## One picture at a time
 *
 * A 12-megapixel photograph is 48MB decoded. Each is decoded, straightened, encoded and embedded
 * before the next is opened, so the working set is one picture and its output rather than the
 * whole stack (HW-02).
 *
 * > FR-126, HW-01, HW-02, UI-03, FR-100, INV-1, INV-6, UI-04, FR-601
 */

import {
  asFileContent,
  checkAcceptedFormats,
  checkDocumentCount,
  createError,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  ToolErrorException,
  type FormatId,
  type InputDocument,
  type ToolContext,
  type ToolError,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { pageSizeFor, placementFor, type PageSizeName } from '../jpg-to-pdf/pages.js';
import { newDocument, saveDocument } from '../pdf-lib/document.js';
import { findSheet, greyAtSearchSize, scaledQuad } from './edges.js';
import { browserCodec, type ScanCodec } from './pixels.js';
import { warpQuad, type RgbaImage } from './warp.js';

const ACCEPTED_FORMATS: readonly FormatId[] = Object.freeze<FormatId[]>(['jpg', 'png']);

/**
 * The longest edge a picture is decoded at. A little above the output's cap (A4 at 300 DPI), so a
 * sheet that fills most of the frame keeps all the detail the page will hold, and a 48-megapixel
 * photograph is not held at full size to produce a page that cannot use it (HW-02).
 */
const DECODE_EDGE_PX = 4096; // config-exempt: working resolution derived from MAX_OUTPUT_EDGE_PX, not an input limit

/** JPEG quality for a page. Text stays crisp; a page stays well under a megabyte. */
const PAGE_QUALITY = 0.85; // config-exempt: encoder quality, a property of the output format

/** What Scan to PDF takes. Plain data, so it survives `postMessage` (DC-06). */
export interface ScanToPdfOptions {
  /** Find each sheet's edges, cut it out and square it up. Off keeps each picture whole. */
  readonly straighten: boolean;
  /** A4, Letter, or each picture's own shape. */
  readonly pageSize: PageSizeName;
}

function classifyDecodeFailure(thrown: unknown): ToolError {
  if (thrown instanceof ToolErrorException) return thrown.error;
  if (thrown instanceof RangeError) return createError('OutOfMemory', { stage: 'process' });
  // A file that passed intake's format sniff and will not decode is damaged — JPG to PDF's
  // conclusion, and its stage, for the same failure.
  return createError('CorruptDocument', { stage: 'stream' });
}

/** One picture as the page it becomes: decoded, straightened if asked, encoded. */
async function pageImageOf(
  source: InputDocument,
  options: ScanToPdfOptions,
  codec: ScanCodec,
): Promise<{ readonly bytes: Uint8Array; readonly width: number; readonly height: number }> {
  let picture: RgbaImage;
  try {
    picture = await codec.decode(source.bytes, source.format, DECODE_EDGE_PX);
  } catch (thrown: unknown) {
    throw new ToolErrorException(classifyDecodeFailure(thrown));
  }

  let page = picture;
  if (options.straighten) {
    const { image, scale } = greyAtSearchSize(picture.data, picture.width, picture.height);
    const sheet = findSheet(image);
    const cut = sheet === undefined ? undefined : warpQuad(picture, scaledQuad(sheet, scale));
    if (cut !== undefined) page = cut;
  }

  try {
    const bytes = await codec.encode(page, PAGE_QUALITY);
    return { bytes, width: page.width, height: page.height };
  } catch (thrown: unknown) {
    throw new ToolErrorException(
      thrown instanceof RangeError ? createError('OutOfMemory', { stage: 'assemble' }) : createError('Internal', {}),
    );
  }
}

/** Run Scan to PDF with the codec exposed, for the suite. Not exported from the package. */
export async function runScanToPdf(
  input: ToolInput,
  options: ScanToPdfOptions,
  ctx: ToolContext,
  codec: ScanCodec = browserCodec,
): Promise<ToolOutput> {
  const sources = input.documents;
  const wrongCount = checkDocumentCount(sources, { min: 1 });
  if (wrongCount !== undefined) throwToolError(wrongCount);
  const wrongFormat = checkAcceptedFormats(sources, ACCEPTED_FORMATS);
  if (wrongFormat !== undefined) throwToolError(wrongFormat);
  const first = sources[0];
  if (first === undefined) throwToolError(createError('InvalidInput', { expectation: 'file-selection' }));

  const document = await newDocument();
  ctx.onProgress({ determinacy: 'determinate', stage: 'process', completed: 0, total: sources.length });

  for (const [index, source] of sources.entries()) {
    ctx.signal.throwIfAborted();
    const picture = await pageImageOf(source, options, codec);
    ctx.signal.throwIfAborted();

    const image = await document.embedJpg(picture.bytes);
    const size = { widthPx: picture.width, heightPx: picture.height };
    const sheet = pageSizeFor(options.pageSize, picture.width > picture.height ? 'landscape' : 'portrait', size, 0);
    const added = document.addPage([sheet.widthPt, sheet.heightPt]);
    added.drawImage(image, placementFor(sheet, size, 0));

    ctx.onProgress({ determinacy: 'determinate', stage: 'process', completed: index + 1, total: sources.length });
  }

  ctx.signal.throwIfAborted();
  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
  const bytes = await saveDocument(document, ctx);

  return {
    documents: [
      {
        // Named after the first picture, as JPG to PDF names its output, without a suffix: a
        // camera capture is already called "scan", and "scan-scanned.pdf" helps nobody.
        suggestedName: derivedName(stemOf(first.name, first.format), [], 'pdf'),
        bytes: asFileContent(bytes),
        format: 'pdf',
      },
    ],
  };
}

/** Scan to PDF. */
export const scanToPdf: ToolModule<ScanToPdfOptions> = defineTool<ScanToPdfOptions>({
  id: 'scan-to-pdf',
  run: (input: ToolInput, options: ScanToPdfOptions, ctx: ToolContext): Promise<ToolOutput> =>
    runScanToPdf(input, options, ctx),
});
