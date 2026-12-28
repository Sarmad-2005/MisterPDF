/**
 * Drop every object nothing points to — FR-122, FR-115.
 *
 * pdf-lib writes every indirect object its context holds, whether or not anything in the
 * document still refers to it. That is harmless for most tools and fatal for two:
 *
 *   - **Redact (FR-122).** Replacing a page's content leaves the old content stream in the
 *     context, unreferenced and intact. No reader would display it and every byte-level search
 *     would find it: the redacted text, still in the file, one `strings` command away. The same
 *     goes for the fonts and images only that content used, and for whatever a previous editor
 *     left behind in an incremental update — superseded revisions are exactly where "deleted"
 *     text survives in PDFs found in the wild.
 *   - **Compress (FR-115).** Dead objects are dead weight, and a document that has been edited
 *     a few times can carry a lot of it.
 *
 * So the sweep is a mark-and-sweep from the trailer: everything reachable from `/Root`,
 * `/Info` and `/Encrypt` is kept and everything else is deleted. Reachability, not "is this
 * referenced from a page", because a document holds plenty that no page names — outlines,
 * named destinations, the metadata stream — and all of it is legitimately the user's.
 *
 * > FR-122, FR-115, FR-800
 */

import {
  PDFArray,
  PDFDict,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
} from 'pdf-lib';

/** Every object reachable from the trailer, by reference. */
export function reachableRefs(document: PDFDocument): ReadonlySet<PDFRef> {
  const { context } = document;
  const reached = new Set<PDFRef>();
  const pending: PDFObject[] = [];

  const { Root, Info, Encrypt } = context.trailerInfo;
  for (const root of [Root, Info, Encrypt]) {
    if (root !== undefined) pending.push(root);
  }

  // Iterative rather than recursive: a page tree or an outline thousands of entries deep is
  // ordinary, and a recursive walk over it is a stack overflow reported as a corrupt file.
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next instanceof PDFRef) {
      if (reached.has(next)) continue;
      reached.add(next);
      const target = context.lookup(next);
      if (target !== undefined) pending.push(target);
    } else if (next instanceof PDFDict) {
      for (const value of next.values()) pending.push(value);
    } else if (next instanceof PDFArray) {
      pending.push(...next.asArray());
    } else if (next instanceof PDFStream) {
      pending.push(next.dict);
    }
  }

  return reached;
}

/**
 * Delete every indirect object the trailer cannot reach. Returns how many were deleted.
 *
 * Run after the last change to the object graph and before saving: anything a tool detaches
 * after the sweep is written out again.
 */
export function sweepUnreachable(document: PDFDocument): number {
  const reached = reachableRefs(document);
  let deleted = 0;
  for (const [ref] of document.context.enumerateIndirectObjects()) {
    if (!reached.has(ref)) {
      document.context.delete(ref);
      deleted += 1;
    }
  }
  return deleted;
}
