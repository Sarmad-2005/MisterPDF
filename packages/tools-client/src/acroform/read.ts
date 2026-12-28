/**
 * Reading a document's form, as a function rather than a tool — FR-119, FR-118.
 *
 * A tool returns documents, and these return an inventory, so they are reads: served in a worker
 * by `serveRead` in `apps/web` and called on the main thread through the shared read bridge. See
 * `apps/web/src/reads/bridge.ts` for why a read is not a tool.
 *
 * ## Two reads, one inventory
 *
 * `readDocumentForm` reports what is there and refuses nothing a valid document can contain.
 * Sign uses it: a document with an XFA form or no form at all is still a document someone can
 * sign, and refusing it would be FR-119's policy leaking into FR-118.
 *
 * `readFillableForm` is FR-119's read, and refuses exactly what the Fill forms tool refuses, by
 * calling the same `checkFillable`. The refusal is decided once, in the worker, so the island
 * says "this is an XFA form" at the moment the file is chosen rather than duplicating the rule
 * and drifting from it — and the tool says the same thing to a programmatic caller (FR-601) who
 * never ran a read.
 *
 * ## Why they take a signal and not a `ToolContext`
 *
 * There is no progress to report: opening a document is one await with nothing to say in the
 * middle of it. The signal is here so that a person who drops one file and immediately another
 * does not wait for the first parse before seeing the second file's fields. The same arrangement
 * as FR-121's read.
 */

import {
  asFileContent,
  createError,
  ToolErrorException,
  type ToolContext,
  type ToolError,
} from '@misterpdf/core';

import { loadDocument } from '../pdf-lib/document.js';
import { classifyDocumentFailure } from '../pdf-lib/errors.js';

import { isFillableKind, readFormFields, type FormInventory } from './fields.js';

/**
 * Refuse a form FR-119 cannot fill, or answer `undefined`.
 *
 * `UnsupportedFormat` with a `feature`, because the file is a PDF and a PDF is what the route
 * accepts: the obstacle is inside it, and the taxonomy's `feature` exists so the message can say
 * so instead of telling the person their PDF is not a PDF.
 *
 * A pure XFA form is refused rather than filled with nothing. pdf-lib cannot read or write XFA,
 * so the alternative is an output identical to the input, which looks like success and is the
 * silent failure this check exists to prevent. A hybrid passes: its AcroForm fields are real.
 *
 * A form whose only fields are signatures and buttons has nothing FR-119 can put a value in, and
 * is refused the same way a document with no form is.
 */
export function checkFillable(inventory: FormInventory): ToolError | undefined {
  if (inventory.technology === 'xfa') {
    return createError('UnsupportedFormat', {
      detected: 'pdf',
      accepted: ['pdf'],
      feature: 'xfa-form',
    });
  }
  if (!inventory.fields.some((field) => isFillableKind(field.kind))) {
    return createError('UnsupportedFormat', {
      detected: 'pdf',
      accepted: ['pdf'],
      feature: 'no-form-fields',
    });
  }
  return undefined;
}

/**
 * What the document's form contains, refusing nothing a valid document can hold.
 *
 * Rejects with a kind: `PasswordRequired` for an encrypted document, `CorruptDocument` for a
 * damaged one or a damaged field tree.
 */
export async function readDocumentForm(
  bytes: Uint8Array,
  signal: AbortSignal = new AbortController().signal,
): Promise<FormInventory> {
  const ctx: ToolContext = { onProgress: () => undefined, signal };

  signal.throwIfAborted();
  const document = await loadDocument(asFileContent(bytes), ctx);
  signal.throwIfAborted();

  try {
    return readFormFields(document);
  } catch (thrown: unknown) {
    // The bytes parsed and the field tree did not: damaged, and the stage is the walk.
    throw new ToolErrorException(classifyDocumentFailure(thrown, 'page-tree'));
  }
}

/**
 * FR-119's read: the inventory, or the refusal the Fill forms tool would give.
 */
export async function readFillableForm(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<FormInventory> {
  const inventory = await readDocumentForm(bytes, signal);
  const refusal = checkFillable(inventory);
  if (refusal !== undefined) throw new ToolErrorException(refusal);
  return inventory;
}
