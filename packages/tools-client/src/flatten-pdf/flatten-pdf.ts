/**
 * Flatten PDF — FR-120.
 *
 * Render form fields and annotations into static page content, so that what the document
 * *shows* and what the document *is* are the same thing. A tool is
 * `(buffers, options) => buffers` (INV-1).
 *
 * ## What flattening is for, and what it costs
 *
 * A filled form shows its values through widget annotations layered over the page; a reviewed
 * document shows its comments the same way. Both depend on the reader understanding
 * annotations, and readers disagree: a form filled in one viewer may print blank from
 * another, and a stamped approval can be moved or deleted by anyone who opens the file.
 * Flattening settles it — the values become page content, and nothing downstream can edit or
 * fail to draw them.
 *
 * It is also irreversible, and that is the honest framing for the interface: the fields stop
 * being fields. Nobody can correct a typo in a flattened form, and the comments cannot be
 * replied to. This tool therefore returns a new document and never claims to have "cleaned
 * up" anything.
 *
 * ## Why the target is one choice rather than two switches
 *
 * `target` is an enumeration, not a pair of booleans, and the reason is that two booleans
 * admit a fourth state — both off — which is a request to flatten nothing. That would have to
 * be refused, and the taxonomy has no expectation for "an option you did not set", so
 * refusing it would mean either a new error kind or an error that names the wrong thing. A
 * union with no empty member cannot express the request at all, which is the better place for
 * the constraint: a programmatic caller (FR-601) gets a type error rather than a runtime one.
 *
 * The two narrower choices are not padding. Flattening a form while keeping comments is how a
 * reviewed form is sent on for signature; flattening comments while keeping the form is how a
 * template is cleaned of review notes before being reissued.
 *
 * ## The order of the two halves
 *
 * Form fields first, annotations second, always. pdf-lib's `form.flatten()` draws each
 * widget's appearance into its page and deletes the widget's object — but leaves the
 * reference to it sitting in the page's `/Annots` array. A document flattened and written out
 * at that point carries a dangling reference per field, which is a structurally broken file
 * that some readers repair silently and others complain about. The annotation pass runs
 * afterwards under every target, including the one that flattens no annotations, because
 * clearing those references is repair rather than flattening.
 *
 * ## A document with no form and no annotations
 *
 * Succeeds, and returns a copy. There is a case for refusing — the user asked for an
 * operation that did nothing — but "nothing to flatten" is not knowable before the file is
 * opened, the result is exactly what was asked for, and a programmatic caller flattening a
 * directory of mixed documents should not have to special-case the clean ones. The interface
 * is where "this document had nothing to flatten" belongs, and it is told: the result summary
 * carries the counts.
 *
 * > FR-100, FR-120, INV-1, UI-04, UI-10, CON-08, PR-12, DC-06, FR-601
 */

import { PDFDict, PDFName, type PDFDocument } from 'pdf-lib';
import {
  asFileContent,
  defineTool,
  derivedName,
  stemOf,
  throwToolError,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { classifyDocumentFailure } from '../pdf-lib/errors.js';
import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument } from '../pdf-lib/single.js';

import { flattenPageAnnotations, type AnnotationScope } from './annotations.js';

/** What to turn into page content. See the heading for why this is one choice. */
export type FlattenTarget = 'everything' | 'form-fields' | 'annotations';

/** What flattening can be told. */
export interface FlattenPdfOptions {
  readonly target: FlattenTarget;
}

/** `/AcroForm`, the catalogue entry that says the document has a form at all. */
const ACRO_FORM = PDFName.of('AcroForm');

/** The annotation scope each target implies. See `AnnotationScope`. */
const SCOPE_BY_TARGET: Readonly<Record<FlattenTarget, AnnotationScope>> = Object.freeze({
  everything: 'all',
  'form-fields': 'none',
  annotations: 'non-widget',
});

/** Flatten PDF. */
export const flattenPdf: ToolModule<FlattenPdfOptions> = defineTool<FlattenPdfOptions>({
  id: 'flatten-pdf',
  run: async (
    input: ToolInput,
    options: FlattenPdfOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const { document, source, pageCount } = await openSingleDocument(input, ctx);

    ctx.onProgress({
      determinacy: 'determinate',
      stage: 'process',
      completed: 0,
      total: pageCount,
    });

    if (options.target !== 'annotations') {
      ctx.signal.throwIfAborted();
      flattenForm(document, ctx);
    }

    try {
      const scope = SCOPE_BY_TARGET[options.target];
      for (let index = 0; index < pageCount; index += 1) {
        ctx.signal.throwIfAborted();

        flattenPageAnnotations(document.getPage(index), document.context, scope);

        ctx.onProgress({
          determinacy: 'determinate',
          stage: 'process',
          completed: index + 1,
          total: pageCount,
        });
      }
    } catch (thrown: unknown) {
      ctx.signal.throwIfAborted();
      throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
    }

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(document, ctx);

    return {
      documents: [
        {
          suggestedName: derivedName(stemOf(source.name, source.format), ['flattened'], 'pdf'),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});

/**
 * Bake the form fields, if the document has a form.
 *
 * ## Why the catalogue is checked rather than `getForm()` called straight away
 *
 * `getForm()` *creates* an `/AcroForm` when the document has none, so calling it on a
 * document that was never a form adds an empty form to the output. That is a change the user
 * did not ask for, in a tool whose entire job is to remove interactivity — and it would make
 * "flatten this plain scan" produce a document that reports itself as a form.
 *
 * ## Why a failure is retried without regenerating appearances
 *
 * pdf-lib's `flatten()` regenerates every field's appearance stream before drawing it, which
 * needs the field's font — and a form whose `/DA` names a font the document does not carry in
 * `/DR` throws there. Regeneration is the right default, because a producer that set
 * `/NeedAppearances` wrote no usable appearance for pdf-lib to draw. But a form that *has*
 * appearance streams needs none of it, and those streams are by definition what the user saw
 * on screen. So a failure falls back to drawing them as they are, which is both more faithful
 * and the difference between an output and a refusal.
 *
 * Only a failure of *both* is a refusal, and it is classified as a damaged document at the
 * page tree, because by this point the file has parsed and what failed was walking it.
 */
function flattenForm(document: PDFDocument, ctx: ToolContext): void {
  if (document.catalog.lookupMaybe(ACRO_FORM, PDFDict) === undefined) return;

  const form = document.getForm();

  try {
    form.flatten();
    return;
  } catch {
    ctx.signal.throwIfAborted();
  }

  try {
    form.flatten({ updateFieldAppearances: false });
  } catch (thrown: unknown) {
    ctx.signal.throwIfAborted();
    throwToolError(classifyDocumentFailure(thrown, 'page-tree'));
  }
}
