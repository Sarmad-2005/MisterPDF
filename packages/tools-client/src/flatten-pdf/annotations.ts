/**
 * Deciding what happens to each annotation, and doing it — FR-120.
 *
 * `appearance.ts` answers where an appearance goes. This answers which annotations get one
 * drawn, which are dropped, and — the part that matters most — which are left exactly as
 * they are. Flattening is lossy by definition, so every branch below is a decision about what
 * the user loses, and none of them should be inferred from the code.
 *
 * ## The four outcomes
 *
 * **Drawn, then dropped.** An annotation with a resolvable normal appearance (`/AP /N`). Its
 * appearance is composited into the page and the annotation is removed. This is what
 * flattening means and it is the common case: stamps, filled fields, ink, highlights.
 *
 * **Dropped without being drawn.** Three kinds. An entry that no longer resolves to a
 * dictionary — which is not a hypothetical, because pdf-lib's own `form.flatten()` deletes
 * each widget object and leaves its reference behind in `/Annots`, so a document flattened
 * without this cleanup ships dangling references to every field it had. A `/Popup`, which is
 * the note window a markup annotation opens on a click and is never part of the page. And an
 * annotation flagged `Hidden` or `NoView`, which is the one branch that would be a
 * *disclosure* if it were wrong: these are annotations the user cannot see, and drawing them
 * into the page content would reveal content that was hidden (ISO 32000-1 12.5.3).
 *
 * **Left alone.** An annotation with no appearance stream, other than the two kinds above.
 * This is the deliberate incompleteness in this tool. A viewer is allowed to synthesise an
 * appearance from an annotation's own properties — a `/Square`'s colour and border, a
 * `/FreeText`'s string — and synthesising appearances is a renderer's job, which this is not.
 * Dropping such an annotation would silently delete something the user can see on screen.
 * Between an output that still carries one interactive annotation and an output that has
 * quietly lost a comment, FR-120 is better served by the first, and CON-08 insists the tool
 * not return a document the user did not ask for.
 *
 * A `/Link` falls here and is worth naming, because it is the case somebody will query: a
 * link has no appearance to bake, so "rendering it into page content" can only mean deleting
 * it, and that would strip every cross-reference and table-of-contents jump from the document
 * in exchange for nothing visible. Links survive flattening.
 *
 * ## Appearance states
 *
 * `/AP /N` is a stream for most annotations and a *dictionary of streams* for anything with
 * states — a checkbox has `/Off` and `/Yes`, and `/AS` says which one is current. Where `/AS`
 * names a state, that state is drawn. Where it does not and there is exactly one state, that
 * one is drawn, because there is nothing else it could be. Where it does not and there are
 * several, the annotation is left alone rather than guessed at: picking the first entry of a
 * dictionary would mean a checkbox flattening to whichever of ticked and unticked the
 * producer happened to write first.
 */

import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFContext,
  type PDFPage,
} from 'pdf-lib';

import {
  appearanceTransform,
  boxOf,
  transformOf,
  IDENTITY,
  type Box,
  type Transform,
} from './appearance.js';

const ANNOTS = PDFName.of('Annots');
const AP = PDFName.of('AP');
const N = PDFName.of('N');
const AS = PDFName.of('AS');
const F = PDFName.of('F');
const RECT = PDFName.of('Rect');
const SUBTYPE = PDFName.of('Subtype');
const BBOX = PDFName.of('BBox');
const MATRIX = PDFName.of('Matrix');

/** Subtype names, as they are written in the file. */
const POPUP = '/Popup';
const WIDGET = '/Widget';

/**
 * The two annotation flags that mean "the user is not seeing this" (ISO 32000-1 12.5.3).
 *
 * Bit 2 is `Hidden` and bit 6 is `NoView`, counted from 1 as the specification counts them,
 * which is why these are 2 and 32 rather than 1 and 5.
 */
const HIDDEN = 2; // config-exempt: annotation flag bit, ISO 32000-1 12.5.3
const NO_VIEW = 32; // config-exempt: annotation flag bit, ISO 32000-1 12.5.3

/** The prefix for the XObject keys this adds to a page's resources. */
const XOBJECT_TAG = 'MPFlat';

/**
 * Which annotations this pass is allowed to flatten.
 *
 * Two of the three exist because a widget annotation *is* an annotation, and the tool offers
 * flattening the form and flattening the comments separately. Treating the two as one set
 * would mean "flatten the annotations" silently destroyed a form the user had asked to keep.
 *
 * - `'all'` — the whole set, which is what FR-120 asks for by default.
 * - `'non-widget'` — everything except form fields, which stay interactive.
 * - `'none'` — flatten nothing. Used when only the form was flattened, where this pass still
 *   has to run: pdf-lib's `form.flatten()` leaves a dangling reference per field, and
 *   removing those is repair rather than flattening, so it happens under every scope.
 */
export type AnnotationScope = 'all' | 'non-widget' | 'none';

/** What happened to one page's annotations. */
export interface FlattenedPage {
  /** Appearances composited into the page content. */
  readonly drawn: number;
  /** Annotations removed without being drawn: unresolvable, `/Popup`, hidden. */
  readonly dropped: number;
  /** Annotations left exactly as they were. See the heading. */
  readonly kept: number;
}

/** Numbers from a PDF array, skipping anything that is not one. */
function numbersOf(array: PDFArray | undefined): readonly number[] {
  if (array === undefined) return [];
  const values: number[] = [];
  for (let index = 0; index < array.size(); index += 1) {
    const entry = array.lookup(index);
    if (entry instanceof PDFNumber) values.push(entry.asNumber());
  }
  return values;
}

/** The stream `/AP /N` resolves to for this annotation's current state, if there is one. */
function normalAppearance(
  annotation: PDFDict,
  context: PDFContext,
): { readonly ref: PDFRef; readonly stream: PDFStream } | undefined {
  const appearances = annotation.lookupMaybe(AP, PDFDict);
  if (appearances === undefined) return undefined;

  const entry = appearances.get(N);
  if (entry === undefined) return undefined;

  // The simple case: `/N` is a reference to the stream.
  if (entry instanceof PDFRef) {
    // `lookup` with no type rather than `lookupMaybe(entry, PDFStream)`, because both shapes
    // below are correct documents rather than damaged ones and pdf-lib's typed lookup
    // *throws* on the one it was not asked for. A checkbox would arrive here as a failure.
    const target = context.lookup(entry);
    if (target instanceof PDFStream) return { ref: entry, stream: target };
    return target instanceof PDFDict ? stateAppearance(annotation, target, context) : undefined;
  }

  if (entry instanceof PDFStream) {
    // A directly written stream, which has no reference of its own yet. `newXObject` needs
    // one, so it is registered here; this changes nothing about the document, since the
    // stream was already part of it.
    return { ref: context.register(entry), stream: entry };
  }

  if (entry instanceof PDFDict) return stateAppearance(annotation, entry, context);

  return undefined;
}

/** The current state's stream out of an `/AP /N` state dictionary. See the heading. */
function stateAppearance(
  annotation: PDFDict,
  states: PDFDict,
  context: PDFContext,
): { readonly ref: PDFRef; readonly stream: PDFStream } | undefined {
  const keys = states.keys();

  const selected = annotation.lookupMaybe(AS, PDFName);
  const key =
    selected !== undefined && states.has(selected)
      ? selected
      : keys.length === 1
        ? keys[0]
        : undefined;
  if (key === undefined) return undefined;

  const entry = states.get(key);
  if (entry instanceof PDFRef) {
    const target = context.lookup(entry);
    return target instanceof PDFStream ? { ref: entry, stream: target } : undefined;
  }
  if (entry instanceof PDFStream) return { ref: context.register(entry), stream: entry };
  return undefined;
}

/** `/BBox` and `/Matrix` off an appearance stream, with the specification's defaults. */
function geometryOf(stream: PDFStream): { readonly bbox: Box; readonly matrix: Transform } | undefined {
  const bbox = boxOf(numbersOf(stream.dict.lookupMaybe(BBOX, PDFArray)));
  if (bbox === undefined) return undefined;
  const matrix = transformOf(numbersOf(stream.dict.lookupMaybe(MATRIX, PDFArray))) ?? IDENTITY;
  return { bbox, matrix };
}

/** Whether the viewer is showing this annotation at all. */
function isHidden(annotation: PDFDict): boolean {
  const flags = annotation.lookupMaybe(F, PDFNumber)?.asNumber() ?? 0;
  // Bitwise, because `/F` is a bit field and testing it any other way would mean dividing by
  // powers of two.
  return (flags & HIDDEN) !== 0 || (flags & NO_VIEW) !== 0;
}

/**
 * Composite one page's annotations into its content and rewrite its `/Annots`.
 *
 * The array is rebuilt from the entries that survive rather than spliced in place, because
 * deleting from an array while walking it is how an annotation gets skipped.
 */
export function flattenPageAnnotations(
  page: PDFPage,
  context: PDFContext,
  scope: AnnotationScope,
): FlattenedPage {
  const annots = page.node.lookupMaybe(ANNOTS, PDFArray);
  if (annots === undefined) return { drawn: 0, dropped: 0, kept: 0 };

  const kept: (PDFRef | PDFDict)[] = [];
  let drawn = 0;
  let dropped = 0;

  for (let index = 0; index < annots.size(); index += 1) {
    const raw = annots.get(index);

    const annotation =
      raw instanceof PDFRef
        ? context.lookupMaybe(raw, PDFDict)
        : raw instanceof PDFDict
          ? raw
          : undefined;

    // An entry that resolves to nothing. pdf-lib's `form.flatten()` leaves one per field.
    if (annotation === undefined || raw === undefined) {
      dropped += 1;
      continue;
    }

    const subtype = annotation.lookupMaybe(SUBTYPE, PDFName)?.asString();

    // Out of scope: untouched, including its flags and its popup. An annotation the user
    // asked to keep is kept whole, not kept minus the parts this pass would have dropped.
    if (scope === 'none' || (scope === 'non-widget' && subtype === WIDGET)) {
      kept.push(raw instanceof PDFRef ? raw : annotation);
      continue;
    }

    if (subtype === POPUP || isHidden(annotation)) {
      dropped += 1;
      continue;
    }

    const rect = boxOf(numbersOf(annotation.lookupMaybe(RECT, PDFArray)));
    const appearance = normalAppearance(annotation, context);
    const geometry = appearance === undefined ? undefined : geometryOf(appearance.stream);

    if (rect === undefined || appearance === undefined || geometry === undefined) {
      // Nothing to bake. See the heading: left as it is, not deleted.
      kept.push(raw instanceof PDFRef ? raw : annotation);
      continue;
    }

    const name = page.node.newXObject(XOBJECT_TAG, appearance.ref);
    const { a, b, c, d, e, f } = appearanceTransform(rect, geometry.bbox, geometry.matrix);

    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(a, b, c, d, e, f),
      // `asString()` writes the leading slash that `drawObject` adds back itself.
      drawObject(name.asString().slice(1)),
      popGraphicsState(),
    );

    drawn += 1;
  }

  if (kept.length === 0) {
    page.node.delete(ANNOTS);
  } else {
    const rebuilt = PDFArray.withContext(context);
    for (const entry of kept) rebuilt.push(entry);
    page.node.set(ANNOTS, rebuilt);
  }

  return { drawn, dropped, kept: kept.length };
}
