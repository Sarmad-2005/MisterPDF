/**
 * Reading a document's outline — FR-102.
 *
 * "Split at bookmarks" means: find the top-level entries of the document outline, work out
 * which page each one points at, and cut there. pdf-lib has no outline API at all — it can
 * neither read nor write one — so this reaches into the object graph through its low-level
 * types, which is what that part of the library is for.
 *
 * It is the one part of split that has no counterpart anywhere in merge, and the reason
 * split is worth building second: merge never asks the document a question.
 *
 * ## What is read, and what is deliberately not
 *
 * Top-level entries only. A chapter's own subsections are cut points nobody asked for: a
 * book with four chapters and sixty subsections would produce sixty-four files, and the
 * user who chose "at bookmarks" meant chapters. Descending is a feature with an interface
 * attached to it (a depth control), not a default.
 *
 * ## Four ways a destination is written, and all four appear in the wild
 *
 * ISO 32000-1 lets an outline entry name its destination in more than one way, and a PDF
 * produced by Word, by LaTeX and by a scanner's software will each pick differently:
 *
 *   1. `/Dest` as an array, whose first element is a reference to the page object. The
 *      straightforward case.
 *   2. `/Dest` as a name or a string — a *named* destination, resolved through the
 *      catalogue's `/Dests` dictionary (the older form) or its `/Names` `/Dests` name tree
 *      (the current one). LaTeX's hyperref writes these, so skipping them would mean
 *      bookmark splitting quietly did nothing on a large share of academic PDFs.
 *   3. `/A`, an action dictionary, whose `/D` holds either of the above. Word writes these.
 *   4. An array whose first element is an integer page *index* rather than a reference,
 *      which is only correct in a remote destination but is written locally often enough
 *      to be worth accepting.
 *
 * An entry whose destination cannot be resolved is skipped rather than refused. A document
 * with one broken bookmark among twelve should split at the eleven that work; refusing the
 * lot because of a malformed action dictionary is the brittle reading, and the empty case —
 * no resolvable bookmark at all — is already a refusal the caller makes (`planSplit`).
 *
 * ## Why nothing here throws
 *
 * Every lookup is defensive and every failure is a skip. A malformed outline is a thing a
 * document can have while being otherwise perfectly readable, and it must not turn a split
 * by page range into a failure. The caller decides what an empty result means.
 *
 * > FR-102, UI-10, INV-1
 */

import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFDocument,
} from 'pdf-lib';

/** One top-level outline entry, reduced to the two things splitting needs. */
export interface Bookmark {
  /** One-based, matching `PageRange`. */
  readonly startPage: number;
  /** The entry's title, or an empty string where it has none or it is unreadable. */
  readonly title: string;
}

/**
 * How many entries are walked before the walk gives up.
 *
 * An outline is a linked list through `/Next`, and a malformed document can contain a cycle
 * — entry A's `/Next` pointing back at A. A `Set` of visited references catches the simple
 * cycle; this catches the pathological case a set does not, which is a very long chain that
 * is not a cycle. Either way the walk terminates, which on a phone is the property that
 * matters (PR-12).
 */
const MAX_OUTLINE_ENTRIES = 10_000; // config-exempt: loop bound against a malformed document, not a product limit

/** A PDF text string, decoded. Both encodings appear; neither is a free-form field of ours. */
function textOf(value: unknown): string {
  if (value instanceof PDFHexString) return value.decodeText();
  if (value instanceof PDFString) return value.asString();
  return '';
}

/**
 * The page a destination array points at.
 *
 * Element zero is the page: a reference in a local destination, an integer index in a
 * remote one. Both are read, and anything else gives nothing.
 */
function pageFromDestinationArray(
  array: PDFArray,
  pageIndexByRef: ReadonlyMap<string, number>,
): number | undefined {
  const target = array.get(0);
  if (target instanceof PDFRef) return pageIndexByRef.get(target.toString());
  if (target instanceof PDFNumber) {
    const index = target.asNumber();
    return Number.isSafeInteger(index) && index >= 0 ? index : undefined;
  }
  return undefined;
}

/**
 * Resolve a named destination through the catalogue.
 *
 * Two places to look, because the specification changed its mind: `/Dests` in the catalogue
 * is the original form and `/Names` `/Dests` is the name tree that replaced it. Producers
 * still write both, so both are read.
 *
 * The name tree is walked rather than assumed flat. A tree with `/Kids` is what a document
 * with many destinations actually has, and reading only the root's `/Names` would resolve
 * nothing on exactly the large documents bookmark splitting is for.
 */
function resolveNamedDestination(
  document: PDFDocument,
  name: string,
  pageIndexByRef: ReadonlyMap<string, number>,
): number | undefined {
  const context = document.context;

  // The older flat dictionary.
  const dests = document.catalog.lookupMaybe(PDFName.of('Dests'), PDFDict);
  const direct = dests?.get(PDFName.of(name));
  if (direct !== undefined) {
    const resolved = destinationValue(context.lookup(direct), pageIndexByRef);
    if (resolved !== undefined) return resolved;
  }

  // The name tree.
  const names = document.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const tree = names?.lookupMaybe(PDFName.of('Dests'), PDFDict);
  if (tree === undefined) return undefined;
  return searchNameTree(document, tree, name, pageIndexByRef, 0);
}

/** How deep a name tree is followed. Depth is the other way a malformed tree does not end. */
const MAX_NAME_TREE_DEPTH = 32; // config-exempt: loop bound against a malformed document

function searchNameTree(
  document: PDFDocument,
  node: PDFDict,
  name: string,
  pageIndexByRef: ReadonlyMap<string, number>,
  depth: number,
): number | undefined {
  if (depth > MAX_NAME_TREE_DEPTH) return undefined;

  const pairs = node.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (pairs !== undefined) {
    // A flat alternating list: key, value, key, value. Read in pairs, so an odd-length
    // array — which is malformed — simply finds nothing rather than reading past the end.
    for (let index = 0; index + 1 < pairs.size(); index += 2) {
      if (textOf(pairs.get(index)) !== name) continue;
      const resolved = destinationValue(
        document.context.lookup(pairs.get(index + 1)),
        pageIndexByRef,
      );
      if (resolved !== undefined) return resolved;
    }
  }

  const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
  if (kids === undefined) return undefined;
  for (let index = 0; index < kids.size(); index += 1) {
    const kid = document.context.lookup(kids.get(index));
    if (!(kid instanceof PDFDict)) continue;
    const resolved = searchNameTree(document, kid, name, pageIndexByRef, depth + 1);
    if (resolved !== undefined) return resolved;
  }
  return undefined;
}

/**
 * A resolved destination value, in any of the shapes one is written in.
 *
 * A destination may be the array itself, or a dictionary with a `/D` holding the array —
 * the form a named destination usually takes. Both are read here so that the two resolvers
 * above do not each have to.
 */
function destinationValue(
  value: unknown,
  pageIndexByRef: ReadonlyMap<string, number>,
): number | undefined {
  if (value instanceof PDFArray) return pageFromDestinationArray(value, pageIndexByRef);
  if (value instanceof PDFDict) {
    const inner = value.lookupMaybe(PDFName.of('D'), PDFArray);
    if (inner !== undefined) return pageFromDestinationArray(inner, pageIndexByRef);
  }
  return undefined;
}

/** The page one outline entry points at, whichever way it says so. */
function pageOf(
  document: PDFDocument,
  entry: PDFDict,
  pageIndexByRef: ReadonlyMap<string, number>,
): number | undefined {
  const context = document.context;

  // 1 and 4: `/Dest` as an array.
  const destination = entry.get(PDFName.of('Dest'));
  if (destination !== undefined) {
    const resolved = destinationValue(context.lookup(destination), pageIndexByRef);
    if (resolved !== undefined) return resolved;

    // 2: `/Dest` as a name or a string.
    const named =
      destination instanceof PDFName ? destination.decodeText() : textOf(context.lookup(destination));
    if (named.length > 0) {
      const byName = resolveNamedDestination(document, named, pageIndexByRef);
      if (byName !== undefined) return byName;
    }
  }

  // 3: `/A`, an action dictionary.
  const action = entry.lookupMaybe(PDFName.of('A'), PDFDict);
  if (action === undefined) return undefined;

  const target = action.get(PDFName.of('D'));
  if (target === undefined) return undefined;

  const resolved = destinationValue(context.lookup(target), pageIndexByRef);
  if (resolved !== undefined) return resolved;

  const named = target instanceof PDFName ? target.decodeText() : textOf(context.lookup(target));
  if (named.length === 0) return undefined;
  return resolveNamedDestination(document, named, pageIndexByRef);
}

/**
 * The document's top-level bookmarks, as cut points.
 *
 * Ascending by page and deduplicated, which is what `planSplit` is written against: two
 * bookmarks on the same page are one cut, and an outline is under no obligation to be in
 * page order — a document whose entries run 1, 40, 12 is unusual and legal. The first title
 * on a page wins, since that is the one the outline presents first.
 *
 * An empty array means "this document has no bookmarks we can cut at", and the caller turns
 * that into a refusal. It does not mean the document is damaged: a document with no outline
 * is the ordinary case, not a fault.
 */
export function readBookmarks(document: PDFDocument): readonly Bookmark[] {
  const outlines = document.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  if (outlines === undefined) return [];

  // `PDFRef` has no value equality, so references are keyed by their string form. A
  // document whose `/Next` chain loops would otherwise be walked forever.
  const pageIndexByRef = new Map<string, number>(
    document.getPages().map((page, index) => [page.ref.toString(), index]),
  );

  const titleByStartPage = new Map<number, string>();
  const seen = new Set<string>();

  let cursor = outlines.get(PDFName.of('First'));
  for (let walked = 0; cursor !== undefined && walked < MAX_OUTLINE_ENTRIES; walked += 1) {
    if (cursor instanceof PDFRef) {
      if (seen.has(cursor.toString())) break;
      seen.add(cursor.toString());
    }

    const entry = document.context.lookup(cursor);
    if (!(entry instanceof PDFDict)) break;

    const pageIndex = pageOf(document, entry, pageIndexByRef);
    if (pageIndex !== undefined) {
      const startPage = pageIndex + 1;
      if (!titleByStartPage.has(startPage)) {
        titleByStartPage.set(startPage, textOf(entry.get(PDFName.of('Title'))));
      }
    }

    cursor = entry.get(PDFName.of('Next'));
  }

  return [...titleByStartPage.entries()]
    .map(([startPage, title]) => ({ startPage, title }))
    .sort((left, right) => left.startPage - right.startPage);
}
