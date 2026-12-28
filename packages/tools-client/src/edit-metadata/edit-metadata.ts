/**
 * Edit metadata — FR-121.
 *
 * Write the title, author, subject and keywords a document reports about itself, or remove all
 * of it. A tool is `(buffers, options) => buffers` (INV-1).
 *
 * ## The read half is not a tool, and cannot be
 *
 * FR-121 asks for read *and* write, and the contract has no shape for a read: a tool returns
 * documents, so a module answering "what is this document's title" would have to return it some
 * other way. Rather than widen the contract for one requirement, the read is a function over a
 * document in `metadata.ts`, which `apps/web` calls from a worker of its own when a file is
 * chosen — the same division the thumbnail renderer already uses, where the engine work is a
 * module and the bundler-shaped part belongs to the app. The tool stays
 * `(buffers, options) => buffers` with nothing bolted to it.
 *
 * This is worth stating plainly rather than leaving for somebody to discover: the alternative
 * considered was a second method on `ToolModule`, and it was rejected because every other tool
 * in the product would then carry a method it does not implement, and a contract with an
 * optional half is not a contract (MNT-01).
 *
 * ## The tool that proved pdf-lib's stamping had to go
 *
 * pdf-lib stamps `/Producer`, `/ModDate` and sometimes `/Creator` onto every document it opens,
 * at load time, unless told not to. This is the tool where that is not a cosmetic annoyance but
 * an outright failure — a strip-all that returns a document reporting `Producer: pdf-lib` has
 * stripped nothing, and a user who cleared the author field would find a fresh modification date
 * in its place.
 *
 * It was fixed here first, as a parameter, and then everywhere: the option is off for every
 * caller in the product, so this tool needs no special handling and `document.ts` carries the
 * argument. Nothing in this module turns it off, which is the point — there is no longer a way to
 * turn it on.
 *
 * ## Why the options are a union
 *
 * `strip` carries no fields, and giving it a `metadata` that is ignored would be a shape where
 * half the value is meaningless half the time — the sort of thing that is fine until somebody
 * reads it as "strip, keeping these". A discriminated union says what each action needs and
 * nothing more, and it stays plain data, so it survives `postMessage` (DC-06) and serialises for
 * the server-side equivalent (FR-601).
 *
 * ## What is deliberately not offered
 *
 * `/Creator` and `/Producer`, which say which software wrote the file rather than anything about
 * its content, and the two dates. FR-121 names four fields and these are not among them; a
 * creation date somebody can set to anything is a small forgery kit, and the dates are the part
 * of a document people rely on being automatic. The strip-all action removes all of them, which
 * is the one thing a user plausibly wants done to them.
 *
 * > FR-100, FR-121, INV-1, INV-6, UI-04, UI-10, PR-12, DC-06, FR-601
 */

import {
  asFileContent,
  defineTool,
  derivedName,
  stemOf,
  type ToolContext,
  type ToolInput,
  type ToolModule,
  type ToolOutput,
} from '@misterpdf/core';

import { saveDocument } from '../pdf-lib/document.js';
import { openSingleDocument } from '../pdf-lib/single.js';

import { stripMetadata, writeMetadata, type DocumentMetadata } from './metadata.js';

/** What editing the metadata can be told. See the heading for why this is a union. */
export type EditMetadataOptions =
  | { readonly action: 'write'; readonly metadata: DocumentMetadata }
  | { readonly action: 'strip' };

/** Edit metadata. */
export const editMetadata: ToolModule<EditMetadataOptions> = defineTool<EditMetadataOptions>({
  id: 'edit-metadata',
  run: async (
    input: ToolInput,
    options: EditMetadataOptions,
    ctx: ToolContext,
  ): Promise<ToolOutput> => {
    const { document, source } = await openSingleDocument(input, ctx);

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'process' });

    // Neither branch walks the document: `/Info` is one dictionary off the trailer and the XMP
    // packet is one entry off the catalogue, so there is nothing here to report progress over.
    // The work in this tool is the parse and the serialisation, which are the other two stages.
    if (options.action === 'strip') {
      stripMetadata(document);
    } else {
      writeMetadata(document, options.metadata);
    }

    ctx.signal.throwIfAborted();
    ctx.onProgress({ determinacy: 'indeterminate', stage: 'assemble' });
    const bytes = await saveDocument(document, ctx);

    return {
      documents: [
        {
          suggestedName: derivedName(
            stemOf(source.name, source.format),
            [options.action === 'strip' ? 'stripped' : 'metadata'],
            'pdf',
          ),
          bytes: asFileContent(bytes),
          format: 'pdf',
        },
      ],
    };
  },
});
