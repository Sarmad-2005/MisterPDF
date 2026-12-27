/**
 * Packing documents into one ZIP — UI-05, FR-102, D-10.
 *
 * One implementation, in a leaf that both the tool tier and the interface tier can reach.
 * Before this package there were two: `zipOf` in `packages/ui`, for UI-05's "download all"
 * button, and `packArchive` in `packages/tools-client`, for Split PDF's
 * `delivery: 'archive'` option. They did the same thing with two different naming rules,
 * and neither package could import the other — INV-1 allows `packages/tools-client` to
 * import `packages/core` and nothing else, which is correct and is what pointed at this
 * package rather than at either of theirs.
 *
 * ## The naming rule, which was the open question
 *
 * `docs/duplication-report.md` left D-10 blocked on one decision: whether the ordinal that
 * sorts a folder of pieces back into page order belongs in the archive's entry names or in
 * the suggested names the tool already produces. Doing both, as the two implementations
 * did, yields `1-report-1-1-2.pdf`.
 *
 * **It belongs in the suggested name, and this package does not add one.** Three reasons,
 * in the order they decided it.
 *
 *   - **The archive is not the only delivery path.** `delivery: 'files'` produces no
 *     archive at all: the pieces go to the user's downloads folder individually, and they
 *     need to sort back into page order *there* too. An ordinal that lives in the packer
 *     only exists on one of the two paths, which means the path without it silently loses
 *     the ordering the ordinal was added for. Putting it in the suggested name puts it on
 *     both, because the suggested name is the one thing every delivery path carries.
 *   - **A packer that renames its entries has an opinion about what they are.** The
 *     `{ naming: 'as-given' | 'ordinal-prefixed' }` option the report sketched exists only
 *     because one caller's names were inadequate; fixing them where they are made is one
 *     rule in one place instead of two rules that have to agree. Split's `pieceName` is
 *     where an ordinal is meaningful, because that is the function that knows the pieces
 *     have an order.
 *   - **It leaves this package with one rule and no options**, which is what a leaf should
 *     have. The result is a function with no configuration to get wrong, and a third tool
 *     that wants an archive gets the same answer without reading this comment.
 *
 * What stays here is **disambiguation**, which is a different problem from ordering: two
 * documents can legitimately suggest the same name — two chapters called "Notes" — and a
 * ZIP with two identically named entries is a ZIP that extracts to one file. That is a
 * property of the *set* being packed rather than of any one document, so only the packer
 * can see it, and it fires only when it must. The ordinary case reads as the user expects.
 *
 * ## Stored, not deflated
 *
 * The entries are PDFs and images, which are already compressed. Deflating them again
 * spends a phone's CPU to make the archive marginally larger. Storing is a copy and a
 * checksum.
 *
 * ## fflate is not an engine
 *
 * INV-2 reserves engine libraries to `packages/engines`, and fflate is not one: it packages
 * results rather than processing documents, and it has to run in the browser, where a
 * server-side adapter cannot. It is MIT, so the licence gate passes without an exception.
 *
 * It is imported dynamically so that a route whose tool produces one document never
 * downloads it (PR-03). Measured, that currently buys nothing inside a worker bundle —
 * Vite inlines dynamic imports when it builds one — and it does buy a separate chunk for
 * page code. The form is kept either way: it costs nothing where it does not pay, and it is
 * what pays off the moment worker code-splitting is turned on.
 *
 * > UI-05, FR-102, PR-03, HW-02, INV-1, INV-2, LIC-02
 */

import { asFileContent, type FileContent, type OutputDocument } from '@misterpdf/core';

/**
 * The entry name for one document within the archive.
 *
 * Its suggested name, except where another document in the same set suggests the same one.
 * The ordinal is the disambiguator and it is applied only to a collision, which is why this
 * reads as a conditional and is not a naming scheme: the scheme is "what the tool called
 * it".
 */
function entryNameFor(documents: readonly OutputDocument[], index: number): string {
  const document = documents[index];
  if (document === undefined) return String(index + 1);
  const name: string = document.suggestedName;
  const collides = documents.some(
    (other, otherIndex) => otherIndex !== index && other.suggestedName === name,
  );
  return collides ? `${index + 1}-${name}` : name;
}

/**
 * Pack documents into a stored ZIP.
 *
 * Returns the bytes rather than a `Blob`, because the two callers want different things
 * from them: `packages/ui` wraps them for a download, and `packages/tools-client` returns
 * them as a tool's output document. Bytes are what both have in common, and a `Blob` would
 * make this package need the DOM.
 *
 * Rejects rather than refusing with a kind: a `ToolError` needs a stage to be useful, and
 * only the caller knows which stage of its own operation this was. Both callers wrap it.
 */
export async function packArchive(
  documents: readonly OutputDocument[],
): Promise<FileContent> {
  const { zip } = await import('fflate');

  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const [index, document] of documents.entries()) {
    entries[entryNameFor(documents, index)] = [document.bytes, { level: 0 }];
  }

  const packed = await new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, { level: 0 }, (error, data) => {
      if (error) reject(error);
      else resolve(data);
    });
  });

  return asFileContent(packed);
}
