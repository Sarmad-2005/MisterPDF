/**
 * Compress PDF — FR-115.
 *
 * Smaller files by the only route a permissively licensed tool has (CON-03, LIC-03): the
 * document's photographs and scans are reduced to the resolution the chosen level allows and
 * re-encoded as JPEG through the browser's own decoder and encoder (`codec.ts`), and its
 * structure is tightened losslessly (`streams.ts`). No Ghostscript, no MuPDF, nothing AGPL —
 * and nothing that would make one easier to add later, because the method is complete without
 * them for the documents that are large for a reason, which are the ones with images in them.
 *
 * What it cannot do is shrink a document that is large because of its fonts or its drawing,
 * and the route says so. A text-only document gets the structural saving, which is usually
 * small and sometimes nothing.
 *
 * ## Never a larger file
 *
 * If the rebuilt document is not smaller than the original, the original bytes are returned
 * exactly as they arrived, and the island reports a saving of nothing. A compressor that hands
 * back a bigger file has made the user's problem worse and told them it helped.
 *
 * ## Reporting
 *
 * FR-115 asks for the original and resulting size. Both are facts the island already has — the
 * file it sent and the document it got back — so the report is computed there, from the bytes,
 * rather than claimed here and trusted there.
 *
 * > FR-115, CON-03, LIC-03, FR-800, FR-801, FR-802, INV-1, INV-6, HW-02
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

import { saveDocument } from '../pdf-lib/document.js';
import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { openSingleDocument } from '../pdf-lib/single.js';
import { sweepUnreachable } from '../pdf-lib/sweep.js';
import { reencodeImage, type ImageCodec } from './codec.js';
import {
  findCandidates,
  isWorthKeeping,
  largestPageEdgePt,
  maxEdgePxFor,
  replaceImage,
  sourceOf,
  targetSizeOf,
} from './images.js';
import { checkLevel, LEVEL_SETTINGS, type CompressionLevel } from './levels.js';
import { compressPlainStreams } from './streams.js';

export { COMPRESSION_LEVELS, DEFAULT_LEVEL, type CompressionLevel } from './levels.js';

/** What Compress takes. Plain data, so it survives `postMessage` (DC-06). */
export interface CompressPdfOptions {
  readonly level: CompressionLevel;
}

/**
 * Re-encode one image, or decide not to.
 *
 * A failure to decode one image is not a failure of the run: the image is left as it was and
 * the rest are still compressed. Running out of memory is, because the next image will too,
 * and cancellation always is.
 */
async function shrinkImage(
  reencode: ImageCodec,
  source: NonNullable<ReturnType<typeof sourceOf>>,
  target: { width: number; height: number },
  quality: number,
  ctx: ToolContext,
): Promise<Uint8Array | undefined> {
  try {
    return await reencode(source, target, quality);
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    if (thrown instanceof RangeError) {
      throwToolError(createError('OutOfMemory', { stage: 'process' }));
    }
    return undefined;
  }
}

/** Compress a document. `codec` is the re-encoding seam, for tests. */
export async function runCompressPdf(
  input: ToolInput,
  options: CompressPdfOptions,
  ctx: ToolContext,
  codec: ImageCodec = reencodeImage,
): Promise<ToolOutput> {
  // Before the parse: an unknown level is the caller's mistake and costs nothing to refuse.
  const wrongLevel = checkLevel(options.level);
  if (wrongLevel !== undefined) throwToolError(wrongLevel);
  const settings = LEVEL_SETTINGS[options.level];

  const { document, source } = await openSingleDocument(input, ctx);

  let candidates: ReturnType<typeof findCandidates>;
  let maxEdgePx: number;
  try {
    candidates = findCandidates(document);
    maxEdgePx = maxEdgePxFor(largestPageEdgePt(document), settings.maxDpi);
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
  }

  ctx.onProgress({ determinacy: 'determinate', stage: 'process', completed: 0, total: candidates.length });
  for (const [position, candidate] of candidates.entries()) {
    ctx.signal.throwIfAborted();
    let imageSource: ReturnType<typeof sourceOf>;
    try {
      imageSource = sourceOf(candidate);
    } catch {
      // A damaged Flate stream: leave the image as the producer wrote it.
      imageSource = undefined;
    }
    if (imageSource !== undefined) {
      const target = targetSizeOf(candidate.width, candidate.height, maxEdgePx);
      const jpeg = await shrinkImage(codec, imageSource, target, settings.quality, ctx);
      if (jpeg !== undefined && isWorthKeeping(candidate.stream.contents.length, jpeg.length)) {
        replaceImage(document, candidate, jpeg, target);
      }
    }
    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: position + 1,
      total: candidates.length,
    });
  }

  ctx.signal.throwIfAborted();
  ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
  try {
    compressPlainStreams(document);
    sweepUnreachable(document);
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    if (thrown instanceof ToolErrorException) throwToolError(thrown.error);
    throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
  }
  const rebuilt = await saveDocument(document, ctx);

  // See the heading: never hand back a larger file.
  const smaller = rebuilt.length < source.bytes.length;
  return {
    documents: [
      {
        suggestedName: derivedName(stemOf(source.name, source.format), ['compressed'], 'pdf'),
        bytes: smaller ? asFileContent(rebuilt) : source.bytes,
        format: 'pdf',
      },
    ],
  };
}

/** Compress PDF. */
export const compressPdf: ToolModule<CompressPdfOptions> = defineTool<CompressPdfOptions>({
  id: 'compress-pdf',
  run: async (input: ToolInput, options: CompressPdfOptions, ctx: ToolContext): Promise<ToolOutput> =>
    runCompressPdf(input, options, ctx),
});
