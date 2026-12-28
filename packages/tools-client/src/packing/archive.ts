/**
 * Packing a tool's pieces into one ZIP — FR-102, FR-104, UI-05.
 *
 * `delivery: 'archive'` makes a tool return exactly one document instead of many, and this
 * is where that happens. It is part of the tool rather than part of result delivery because
 * it changes the tool's *output*: the programmatic interface and the server-side equivalent
 * (FR-601) ask for an archive by passing an option, not by pressing a button that only
 * exists in a browser.
 *
 * It moved out of `split-pdf/` when Extract pages needed the same thing (FR-104). Two tools
 * now offer the same choice between several files and one archive, and the refusal below is
 * the part neither of them should be writing twice — a `RangeError` from packing is
 * `OutOfMemory` at `assemble`, and a copy that forgot the stage would lose REL-03's message
 * on one of the two routes.
 *
 * The packing itself is `packages/archive`. What is left here is the one thing that is the
 * tool's and not the packer's: resolving a failure to a kind from the taxonomy, with the
 * stage this run was at when it happened.
 *
 * ## Why the ordinal is in the suggested name and not in the archive
 *
 * It used to be in both, which produced `1-report-01-1-3.pdf`. The tool's own naming is
 * where it belongs, because `delivery: 'files'` has no archive and those pieces need to sort
 * back into page order in the user's downloads folder just as much.
 * The full reasoning is in `packages/archive/src/zip.ts`, which is where the decision was
 * taken (D-10).
 */

import { packArchive } from '@misterpdf/archive';
import {
  createError,
  ToolErrorException,
  type FileContent,
  type OutputDocument,
} from '@misterpdf/core';

/**
 * Pack, and resolve any failure to a kind from the taxonomy.
 *
 * Packing can fail in exactly one interesting way — the allocation for an archive of every
 * piece at once, which on a mid-range phone is the largest single allocation the run makes
 * (HW-02). That is `OutOfMemory` at `assemble`, and REL-03 requires the stage so the user is
 * told which part of the operation their device could not finish. Anything else is ours.
 */
export async function packArchiveOrRefuse(
  documents: readonly OutputDocument[],
): Promise<FileContent> {
  try {
    return await packArchive(documents);
  } catch (thrown: unknown) {
    if (thrown instanceof RangeError) {
      throw new ToolErrorException(createError('OutOfMemory', { stage: 'assemble' }));
    }
    throw new ToolErrorException(createError('Internal', {}));
  }
}
