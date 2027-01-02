/**
 * Tools the specification lists that the product deliberately does not ship — LIC-04.
 *
 * LIC-04: "Where LIC-03 excludes a preferred engine, the substitute path shall be used and
 * the resulting functional limitation recorded against the affected requirement." This is
 * that record, for the requirement where no substitute path exists. An entry here is not a
 * tool: it has no route, no island, no page, no sitemap entry and no API operation, and the
 * tests in `registry.test.ts`, `apps/web` and `apps/api` fail if it acquires any of them. Its
 * slug is reserved, so the tool can be added under the address its requirement implies once
 * the issue it waits on is closed — and closing it is an edit here and a registry entry, no
 * more, because INV-2 keeps the engine behind an adapter.
 *
 * Like a registry entry, an entry carries facts and no prose (INV-5); the reasoning is in
 * the comment beside it, where a reviewer reads it.
 */

/** The requirements that may be withheld, each pending the decision that decides it. */
export type WithheldRequirement = 'FR-209';

export interface WithheldTool {
  /** The requirement the tool would satisfy. */
  readonly requirement: WithheldRequirement;
  /** The slug it would be served at. Reserved: no registered tool may take it. */
  readonly slug: string;
  /** The open issue whose closing decides whether it ships (SRS Section 5). */
  readonly pendingIssue: 'OI-01';
  /** The licensing rule that excludes the engines that would serve it (SRS 3.6.1). */
  readonly excludedBy: 'LIC-03';
  /** Those engines, and the licence that puts them out of reach. */
  readonly excludedEngines: readonly { readonly engine: string; readonly licence: 'AGPL-3.0' }[];
}

export const WITHHELD_TOOLS: readonly WithheldTool[] = Object.freeze([
  // FR-209, PDF to PDF/A, pending OI-01. ISO 19005 asks for every font embedded, every colour
  // in a declared space with an output intent, and no encryption, transparency or external
  // content — a rewrite of the document's contents, not of its structure. The engines that do
  // that rewrite for an arbitrary PDF are Ghostscript and MuPDF, both AGPL-3.0: in a public
  // service LIC-03 excludes them until a commercial licence is obtained and recorded, which is
  // the decision OI-01 waits on. There is no substitute path to take instead (LIC-04). qpdf
  // and pdf-lib restructure a PDF but cannot embed a font it does not carry or convert its
  // colours; LibreOffice writes PDF/A only from documents it opens itself, and its PDF import
  // is a page of positioned text boxes (OI-04); veraPDF validates conformance but does not
  // convert to it. Labelling a document PDF/A without making it conform would be worse than
  // not offering the tool, since the point of the format is that an archive can trust it.
  Object.freeze({
    requirement: 'FR-209',
    slug: 'pdf-to-pdfa',
    pendingIssue: 'OI-01',
    excludedBy: 'LIC-03',
    excludedEngines: Object.freeze([
      Object.freeze({ engine: 'Ghostscript', licence: 'AGPL-3.0' }),
      Object.freeze({ engine: 'MuPDF', licence: 'AGPL-3.0' }),
    ]),
  } satisfies WithheldTool),
]);
