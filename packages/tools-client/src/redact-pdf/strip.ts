/**
 * Everything besides the page content that could still carry what was redacted — FR-122.
 *
 * Rasterising a page removes its content stream. It does not remove the other places a PDF
 * keeps text about a page, and each of these has leaked real redactions:
 *
 *   - **The page dictionary itself.** Annotations (comments, link targets, form widgets), the
 *     embedded thumbnail — a small picture of the *unredacted* page — page-level metadata,
 *     private application data and additional actions. A redacted page keeps only its place
 *     in the page tree; everything else is rebuilt.
 *   - **Form fields.** A widget removed from the page leaves its field in the form, with its
 *     value. A field whose every widget was on a redacted page goes with them; one that also
 *     appears on a page nobody redacted stays, because its value is still showing there.
 *   - **The XFA packet.** A copy of every form value, in XML, beside the form.
 *   - **The structure tree.** Tagged PDFs carry the page's text a second time for assistive
 *     technology: `/ActualText`, `/Alt`, `/E`. It describes content that no longer exists, and
 *     pruning it element by element is the kind of partial edit that misses one — so it goes
 *     whole. That costs the document's tagging; the alternative costs the redaction.
 *
 * What is deliberately left alone is anything that is not about a page: the document
 * information dictionary and XMP (FR-800 — the route says so), outlines, and attachments. The
 * user is told about those, because only they know whether a bookmark names the thing
 * they removed.
 *
 * Everything here detaches; nothing deletes. `sweepUnreachable` runs afterwards and is what
 * takes the detached objects out of the file.
 *
 * > FR-122, FR-800
 */

import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFRef,
  type PDFDocument,
  type PDFPage,
} from 'pdf-lib';

const KIDS = PDFName.of('Kids');
const FIELDS = PDFName.of('Fields');
const CALCULATION_ORDER = PDFName.of('CO');
const ANNOTS = PDFName.of('Annots');
const KEPT_PAGE_KEYS: ReadonlySet<string> = new Set(['/Type', '/Parent']);

/** The references a page's annotation array holds. */
export function annotationRefsOf(page: PDFPage): readonly PDFRef[] {
  const annots = page.node.lookup(ANNOTS);
  if (!(annots instanceof PDFArray)) return [];
  return annots.asArray().filter((entry): entry is PDFRef => entry instanceof PDFRef);
}

/**
 * Empty a page dictionary down to its place in the tree.
 *
 * Every key but `/Type` and `/Parent` is deleted — including the inheritable ones, which the
 * caller then sets explicitly so that nothing inherited from an ancestor applies to the
 * rebuilt page.
 */
export function emptyPage(page: PDFPage): void {
  for (const key of page.node.keys()) {
    if (!KEPT_PAGE_KEYS.has(key.asString())) page.node.delete(key);
  }
}

/**
 * Drop every form field whose widgets were all on redacted pages. Returns how many went.
 *
 * `removed` is the set of annotation references taken off those pages. A field is a tree: a
 * terminal field either is its own widget or has widgets as kids, and a non-terminal field has
 * fields as kids. A kid is kept if it is not one of the removed widgets and, when it has kids
 * of its own, if any of them is kept; an emptied parent goes with its last child.
 */
export function dropFieldsOn(document: PDFDocument, removed: ReadonlySet<PDFRef>): number {
  const acroForm = document.catalog.lookup(PDFName.of('AcroForm'));
  if (!(acroForm instanceof PDFDict)) return 0;

  let dropped = 0;
  const keep = (entry: unknown, depth: number): boolean => {
    if (!(entry instanceof PDFRef)) return true;
    if (removed.has(entry)) {
      dropped += 1;
      return false;
    }
    const field = document.context.lookup(entry);
    if (!(field instanceof PDFDict) || depth > MAX_FIELD_DEPTH) return true;
    const kids = field.lookup(KIDS);
    if (!(kids instanceof PDFArray)) return true;
    const kept = kids.asArray().filter((kid) => keep(kid, depth + 1));
    if (kept.length === kids.size()) return true;
    if (kept.length === 0) {
      dropped += 1;
      return false;
    }
    field.set(KIDS, document.context.obj(kept));
    return true;
  };

  const fields = acroForm.lookup(FIELDS);
  if (fields instanceof PDFArray) {
    const keptFields = fields.asArray().filter((field) => keep(field, 0));
    acroForm.set(FIELDS, document.context.obj(keptFields));
  }

  // The calculation order names fields by reference, so a dropped field listed there would
  // stay reachable — and its value with it.
  const order = acroForm.lookup(CALCULATION_ORDER);
  if (order instanceof PDFArray) {
    const still = new Set(reachableFieldRefs(document));
    acroForm.set(
      CALCULATION_ORDER,
      document.context.obj(order.asArray().filter((entry) => entry instanceof PDFRef && still.has(entry))),
    );
  }

  return dropped;
}

/** Field trees deeper than this are malformed, and are left as they are rather than walked. */
const MAX_FIELD_DEPTH = 64; // config-exempt: a guard against cyclic field trees, not a setting

/** Every field reference still reachable from the form's field list. */
function reachableFieldRefs(document: PDFDocument): PDFRef[] {
  const acroForm = document.catalog.lookup(PDFName.of('AcroForm'));
  if (!(acroForm instanceof PDFDict)) return [];
  const found: PDFRef[] = [];
  const pending: { entry: unknown; depth: number }[] = [];
  const fields = acroForm.lookup(FIELDS);
  if (fields instanceof PDFArray) for (const entry of fields.asArray()) pending.push({ entry, depth: 0 });
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (!(next.entry instanceof PDFRef) || next.depth > MAX_FIELD_DEPTH) continue;
    found.push(next.entry);
    const field = document.context.lookup(next.entry);
    const kids = field instanceof PDFDict ? field.lookup(KIDS) : undefined;
    if (kids instanceof PDFArray) {
      for (const entry of kids.asArray()) pending.push({ entry, depth: next.depth + 1 });
    }
  }
  return found;
}

/** Remove the XFA packet, the second copy of every form value. */
export function dropXfa(document: PDFDocument): void {
  const acroForm = document.catalog.lookup(PDFName.of('AcroForm'));
  if (!(acroForm instanceof PDFDict)) return;
  acroForm.delete(PDFName.of('XFA'));
  acroForm.delete(PDFName.of('NeedsRendering'));
}

/** Remove the structure tree, and the catalogue's claim that the document is tagged. */
export function dropStructureTree(document: PDFDocument): void {
  document.catalog.delete(PDFName.of('StructTreeRoot'));
  document.catalog.delete(PDFName.of('MarkInfo'));
}
