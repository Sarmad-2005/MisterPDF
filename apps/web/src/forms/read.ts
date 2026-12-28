/**
 * Asking a worker which fields a form has — FR-119, FR-501, PR-12, INV-6.
 *
 * FR-119's read, on the shared read bridge in `../reads/bridge.ts`. The worker answers with the
 * form's inventory, or with the refusal the Fill forms tool would give — an XFA form, a document
 * with no fields — so the person is told at the moment they choose the file, not after they have
 * looked for fields that are not there.
 *
 * Only types cross from the tools package: a value import would put pdf-lib in the page's own
 * chunk (FR-501), which `routes.test.ts` and `bundle.test.ts` check.
 */

import type { FormInventory } from '@misterpdf/tools-client';

import { readInWorker } from '../reads/bridge.js';

/** The technologies a read can report, as a value this side of the boundary. */
const TECHNOLOGIES: readonly string[] = Object.freeze(['none', 'acroform', 'hybrid', 'xfa']);

/** The kinds a field can be, as a value this side of the boundary; checked in `read.test.ts`. */
export const FIELD_KINDS: readonly string[] = Object.freeze([
  'text',
  'checkbox',
  'radio',
  'dropdown',
  'listbox',
  'signature',
  'button',
]);

/**
 * Whether the worker answered with an inventory.
 *
 * Shallow on purpose: the shape of each field is the reader's, tested where the reader is, and a
 * deep check here would be a second statement of it to drift. What is checked is what the island
 * branches on before it touches a field — that there is a list, and that each entry names a kind
 * the island knows how to render.
 */
export function isFormInventory(value: unknown): value is FormInventory {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as {
    readonly technology?: unknown;
    readonly pageCount?: unknown;
    readonly fields?: unknown;
  };
  return (
    typeof candidate.technology === 'string' &&
    TECHNOLOGIES.includes(candidate.technology) &&
    typeof candidate.pageCount === 'number' &&
    Array.isArray(candidate.fields) &&
    candidate.fields.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { readonly name?: unknown }).name === 'string' &&
        FIELD_KINDS.includes(String((entry as { readonly kind?: unknown }).kind)),
    )
  );
}

/** Starts this read's worker. A literal URL, so the bundler emits it. */
function spawn(): Worker {
  return new Worker(new URL('../workers/read-form.worker.ts', import.meta.url), {
    type: 'module',
  });
}

/**
 * The fields of the form in `bytes`, or the refusal Fill forms would give it.
 *
 * Rejects with a `ToolErrorException` carrying a kind, which the island renders through
 * `ErrorNotice`.
 */
export async function readFormInWorker(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<FormInventory> {
  return readInWorker(spawn, bytes, isFormInventory, signal);
}

/** Starts the non-refusing read's worker. A literal URL, so the bundler emits it. */
function spawnDocumentReader(): Worker {
  return new Worker(new URL('../workers/read-document-form.worker.ts', import.meta.url), {
    type: 'module',
  });
}

/**
 * What the document's form holds, refusing nothing a valid document can contain — FR-118.
 *
 * Sign's read. A document with no form, or one FR-119 could not fill, is still a document a
 * person can sign; only damage and encryption are refused, as they are by every read.
 */
export async function readDocumentFormInWorker(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<FormInventory> {
  return readInWorker(spawnDocumentReader, bytes, isFormInventory, signal);
}
