/**
 * Packing the pieces into one ZIP — FR-102, UI-05, INV-1.
 *
 * `delivery: 'archive'` makes split return exactly one document instead of many, and this
 * is where that happens. It is part of the tool rather than part of result delivery
 * because it changes the tool's *output*: the programmatic interface and the server-side
 * equivalent (FR-601) ask for an archive by passing an option, not by pressing a button
 * that only exists in a browser.
 *
 * ## This overlaps `zipOf` in packages/ui, on purpose
 *
 * `packages/ui/src/result/deliver.ts` already packs several output documents into a ZIP for
 * UI-05's "download all" button, with its own rule for disambiguating two pieces that
 * suggest the same name. This is a second implementation of the same operation with a
 * different rule, in a package that cannot import the first — INV-1 allows
 * `packages/tools-client` to import `packages/core` and nothing else, and that is correct:
 * `packages/ui` renders, and a tool does not.
 *
 * So the duplication here is not laziness, it is the boundary telling us where the code
 * actually belongs, which is neither of the two packages it currently sits in. See
 * `docs/duplication-report.md`.
 *
 * ## fflate is not an engine
 *
 * INV-2 reserves engine libraries to `packages/engines`, and fflate is not one: it packages
 * results rather than processing documents, and it has to run in the browser where a
 * server-side adapter cannot. `packages/ui` already depends on it for the same reason, and
 * it is MIT, so the licence gate passes without an exception.
 *
 * It is imported dynamically, and — measured, not assumed — that currently buys nothing.
 * Vite inlines dynamic imports when it builds a worker, so fflate ends up inside the
 * worker's own chunk: 468KB for split's worker against 432KB for merge's, with no separate
 * chunk emitted and no `import(` left in the output. A split that delivers separate files
 * downloads the compressor anyway.
 *
 * The dynamic form is kept regardless, for two reasons. It costs nothing — the bytes are in
 * that chunk either way — and it is the shape that pays off the moment worker code-splitting
 * is turned on, which is a build-configuration change rather than a rewrite. What it must
 * not do is read as a PR-03 saving that has been made: it has not been. `deliver.ts` in
 * `packages/ui` makes the same import for the same reason and *does* get a separate chunk,
 * because that one is built as page code.
 */

import {
  asFileContent,
  createError,
  ToolErrorException,
  type FileContent,
  type OutputDocument,
} from '@misterpdf/core';

/**
 * Pack documents into a stored ZIP.
 *
 * Stored rather than deflated, for the reason `deliver.ts` gives: the entries are PDFs,
 * which are already compressed, so deflating them spends a phone's CPU to make the archive
 * marginally larger. Storing is a copy and a checksum.
 *
 * Names are made unique by prefixing an ordinal to *every* entry rather than only to the
 * ones that collide. That is the opposite of what `zipOf` does, and it is the right rule
 * here for a reason that is specific to splitting: the pieces have an order, that order is
 * the order of the pages in the original document, and a folder of extracted files that
 * does not sort back into that order is a folder the user has to reassemble by hand.
 * Ordinals are padded so that `10` sorts after `9` rather than after `1`.
 */
export async function packArchive(documents: readonly OutputDocument[]): Promise<FileContent> {
  const { zip } = await import('fflate');

  const width = String(documents.length).length;
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const [index, document] of documents.entries()) {
    const ordinal = String(index + 1).padStart(width, '0');
    entries[`${ordinal}-${document.suggestedName}`] = [document.bytes, { level: 0 }];
  }

  const packed = await new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, { level: 0 }, (error, data) => {
      if (error) reject(error);
      else resolve(data);
    });
  });

  return asFileContent(packed);
}

/**
 * Pack, and resolve any failure to a kind from the taxonomy.
 *
 * `packArchive` can fail in exactly one interesting way — the allocation for an archive of
 * every piece at once, which on a mid-range phone is the largest single allocation the run
 * makes (HW-02). That is `OutOfMemory` at `assemble`, and REL-03 requires the stage so the
 * user is told which part of the operation their device could not finish. Anything else is
 * ours.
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
