/**
 * The tool registry — INV-5, FR-500, FR-503, DC-02.
 *
 * The single source of truth for which tools exist. Routes, navigation, the tools index,
 * the sitemap, `robots.txt` and per-route metadata are generated from this list, so adding
 * a tool is adding an entry here and a tool module: it touches no routing code. A test
 * fails on any mismatch in either direction — an entry with no route, a route with no entry
 * — and another fails on an entry with no module behind it.
 *
 * ## What an entry holds, and what it does not
 *
 * Structural facts only. Every field below is read by something: the id by routing, the
 * path by the canonical URL and the sitemap; the category by the index, which groups by it;
 * the tier by the indicator UI-09 requires; the accepted formats by intake validation, by
 * the picker's filter and by the `UnsupportedFormat` error that rejection produces; the
 * minimum by the affordance that tells someone they need a second file; the output shape by
 * what the interface has to bound before the run starts; the structured-data type by the
 * JSON-LD the route emits.
 *
 * No prose. The words a visitor reads — display name, description, search-result title,
 * meta description, every answered question — are catalogue entries derived from the
 * identifier by `toolStringId` in `content.ts`, which is where the reasoning is written
 * down. UI-11 requires Urdu to be addable without a code change, and that does not hold if
 * half the words live in a structural table the catalogue's completeness type cannot see.
 *
 * No React component, no tool module, no worker URL. Those live in `apps/web`, which is the
 * only package that knows what a bundle is. `packages/core` is a leaf and stays one.
 */

import { mediaTypesFor } from '../formats/media-types.js';
import type { FormatId } from '../errors/kinds.js';
import type { ToolCategory } from './categories.js';
import type { RegisteredToolId } from './ids.js';

/**
 * Which tier performs the work.
 *
 * Read by the interface, not only recorded: UI-09 requires client-side tools to display a
 * persistent indicator that the file is not uploaded, and that indicator must not appear
 * on a route where it would be false. A boolean named `isClientSide` would do the same job
 * today and be wrong the moment the AI tier arrives (FR-300), which is neither of the
 * other two.
 */
export type ToolTier = 'client' | 'server' | 'ai';

/**
 * How many documents a run produces.
 *
 * Not a count — split's count is a function of the options and of a page count nothing
 * knows until the document is parsed. The distinction that can be made before any of that
 * is whether the answer is "one" or "as many as the options ask for", and the interface
 * needs it before the run starts in two places: whether to offer a ZIP archive at all
 * (UI-05), and whether an output bound applies (HW-02, INV-4). An interval of 1 over a
 * 4,000-page document asks for 4,000 documents, every one of which has to be built and held
 * before any can be saved, and the device the budgets are measured on does not survive it.
 */
export type ToolOutputShape = 'one-document' | 'many-documents';

/**
 * The most documents a route accepts, or `'unbounded'` where there is no ceiling.
 *
 * A sentinel rather than an optional field, and the choice is about the other thirty-nine
 * entries. `maximumDocuments?: number` makes unbounded the default, so a tool that takes
 * exactly one file and whose author forgot the line accepts twenty — intake would let them
 * through and the tool would refuse the set afterwards, which is the slowest possible place
 * to find out. Required, with a word for "no ceiling", makes it a decision per tool.
 *
 * Not `Infinity`: it is a number that no longer satisfies `Number.isSafeInteger`, cannot be
 * serialised to JSON for the programmatic interface (FR-601), and reads as a quantity when
 * what is meant is the absence of one.
 */
export type MaximumDocuments = number | 'unbounded';

/**
 * The schema.org type a route declares itself as — FR-503.
 *
 * On the entry rather than in the route template, which hardcoded `WebApplication` for
 * every tool. That was right for the two that exist and will not stay right: the AI tier
 * (FR-300) is an authenticated subscriber feature, which is a different thing to declare
 * than a free browser utility, and a route whose structured data describes it wrongly is
 * worse off than one carrying none.
 *
 * A closed union of schema.org vocabulary rather than a free string, for the same reason
 * the error taxonomy is closed: a typo in structured data is invisible until a search
 * engine quietly stops showing the rich result.
 */
export type StructuredDataType = 'WebApplication' | 'SoftwareApplication';

/** One tool, as the product ships it. */
export interface ToolRegistryEntry {
  /**
   * The slug, which is also the identifier and the last segment of the route.
   *
   * One value rather than three, because three would be three chances to disagree — and the
   * disagreement is silent: a page generated from one and advertised as another is a 404 in
   * the sitemap that nothing fails on at build time. The registry/route test asserts
   * `path === '/' + id` for exactly that reason.
   */
  readonly id: RegisteredToolId;
  /**
   * The route, flat at the domain root — DC-02, which is a search-keyword decision rather
   * than a style one. Typed as a template literal so that a missing leading slash does not
   * compile; the test checks the rest, which is that there is no second segment.
   */
  readonly path: `/${string}`;
  /**
   * Where the tool sits among the other forty — DC-03.
   *
   * Grouping only. Never a path segment: DC-02 keeps routes flat, so reclassifying a tool
   * moves it in the index and changes no URL.
   */
  readonly category: ToolCategory;
  readonly tier: ToolTier;
  /**
   * What intake accepts, by content inspection rather than by extension (FR-220).
   *
   * Three readers, which is why it is here rather than in each of them: the `accepted` list
   * in the `UnsupportedFormat` error a rejection produces, the file picker's filter
   * (`mediaTypesFor`, UI-02), and the formats a route advertises. They cannot drift apart
   * because there is one list.
   */
  readonly acceptedFormats: readonly FormatId[];
  /**
   * The fewest documents the operation is meaningful for.
   *
   * FR-101 says "two or more", and this is how the interface knows to say so rather than
   * offering a merge of one file that would silently copy it. Not an error kind: a
   * selection that is not finished yet is a state, not a failure (UI-10).
   */
  readonly minimumDocuments: number;
  /**
   * The most documents the route accepts — D-6.
   *
   * The half of the input arity that was missing. "Split takes exactly one file" used to be
   * expressible only inside the tool, as `checkDocumentCount(sources, { min: 1, max: 1 })`,
   * so intake on `/split-pdf` accepted a drop of five documents and the island silently kept
   * the first — no message, four files ignored, and nothing in the interface saying which one
   * it was working on. Declared here, intake refuses the extras with a kind the user reads
   * (UI-10), and the tool's own check becomes the backstop it was meant to be rather than the
   * only statement of the bound.
   *
   * ## This is the route's bound, not the tool's
   *
   * They are allowed to differ and for merge they do: the route asks for two documents
   * (FR-101 says "two or more"), while `mergePdf` accepts one, because one document merges to
   * a copy of itself and that is a perfectly well-defined operation for the programmatic
   * interface to ask for (FR-601). The registry describes what a *route* offers a visitor;
   * `DocumentBounds` in `packages/core/src/tool` describes what the contract will honour. A
   * tool therefore keeps its own bounds rather than reading them from here — the two FR-601
   * callers have no registry — and the overlap is deliberate duplication of the kind the
   * contract exists to allow.
   */
  readonly maximumDocuments: MaximumDocuments;
  readonly outputShape: ToolOutputShape;
  readonly structuredDataType: StructuredDataType;
}

/**
 * Every tool route.
 *
 * Two entries, because two tools are built. The specification lists forty-one and
 * `docs/SRS.md` is the register of the plan; this is the register of what exists. An id
 * here with no route behind it fails the mismatch test, which is the point of having one.
 */
export const TOOL_REGISTRY: readonly ToolRegistryEntry[] = Object.freeze([
  Object.freeze({
    id: 'merge-pdf',
    path: '/merge-pdf',
    category: 'organise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 2,
    // No ceiling: the limit on a merge is what the device can hold, which intake enforces in
    // bytes (HW-02, PR-06) rather than in files. Ten 5MB documents and five hundred 100KB
    // ones are the same problem and a file count cannot tell them apart.
    maximumDocuments: 'unbounded',
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-102. Three fields carry the whole of what this entry says differently, and all three
  // are doing real work. `minimumDocuments: 1` keeps the affordance that tells a merge user
  // to add a second file off a route where one document *is* the operation,
  // `maximumDocuments: 1` is what makes intake refuse the second rather than discard it, and
  // `outputShape: 'many-documents'` is what the island registry reads to decide that this
  // tool needs an output bound (HW-02) — merge cannot exceed one output document and has
  // nothing to bound.
  Object.freeze({
    id: 'split-pdf',
    path: '/split-pdf',
    category: 'organise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    // Exactly one, which is the bound D-6 said belonged here. There is no reading of "split
    // these two documents" into one operation: the page numbers the user typed would refer to
    // two different documents.
    maximumDocuments: 1,
    outputShape: 'many-documents',
    structuredDataType: 'WebApplication',
  }),
  // --- Batch A: the four tools that share a page-selection interface (FR-103 to FR-106) ---
  //
  // Four entries that differ in three fields between them, which is the registry working: the
  // tools themselves differ by about one line each, and everything a route needs to be
  // generated differently is said here rather than in a template.
  //
  // All four take exactly one document, for the reason split does — there is no reading of
  // "remove pages 2 to 4 from these three documents" as one operation, because the page
  // numbers would refer to three different documents.
  Object.freeze({
    id: 'remove-pages',
    path: '/remove-pages',
    category: 'organise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // The one entry in the batch that says `many-documents`, and it is what the mount reads to
  // decide this tool needs an output bound (HW-02): `output: 'separate'` produces one document
  // per chosen page, and a 500-page selection is 500 documents held at once. The other three
  // cannot exceed one output document and have nothing to bound.
  Object.freeze({
    id: 'extract-pages',
    path: '/extract-pages',
    category: 'organise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'many-documents',
    structuredDataType: 'WebApplication',
  }),
  Object.freeze({
    id: 'organize-pages',
    path: '/organize-pages',
    category: 'organise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  Object.freeze({
    id: 'rotate-pages',
    path: '/rotate-pages',
    category: 'organise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // --- Batch B: the four tools that place something onto a page (FR-107 to FR-110) ---
  //
  // All four take exactly one document and produce exactly one, bar the watermark, which also
  // accepts an image to stamp and therefore declares two.
  //
  // FR-107. `organise` rather than `edit`: cropping changes a page's boundaries rather than
  // adding anything to it, which puts it with the page operations a visitor is already on this
  // part of the site for. The category taxonomy says so too — FR-101 to FR-107 is `organise`.
  Object.freeze({
    id: 'crop-pdf',
    path: '/crop-pdf',
    category: 'organise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-108. `edit` rather than `organise`: it adds something to a page rather than changing
  // which pages there are, and the category taxonomy puts FR-108 to FR-110 here.
  Object.freeze({
    id: 'add-page-numbers',
    path: '/add-page-numbers',
    category: 'edit',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-109, and the one entry in either batch that accepts more than one document — because
  // the contract leaves it nowhere else to put the image. Options must be plain data, since
  // they cross a `postMessage` boundary (DC-06) and must serialise to a request body
  // (FR-601), and `PlainOptions` rejects a `Uint8Array`: a watermark image in the options does
  // not compile. So it arrives as a second `InputDocument`, which is transferred rather than
  // copied and therefore costs the main thread nothing (PR-12).
  //
  // Three accepted formats and `maximumDocuments: 2` follow from that. The tool sorts them by
  // format rather than by position, so intake can accept a drop of two files in either order.
  Object.freeze({
    id: 'add-watermark',
    path: '/add-watermark',
    category: 'edit',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf', 'png', 'jpg']),
    minimumDocuments: 1,
    maximumDocuments: 2,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-110. One document and one output, like page numbers: the bands are text the caller
  // supplies rather than a file, so nothing else has to arrive. `edit` rather than `organise`
  // because it changes what a page says rather than which pages there are.
  Object.freeze({
    id: 'add-header-footer',
    path: '/add-header-footer',
    category: 'edit',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-111. Accepts PNG as well as JPEG, on a route named for what people search for: the
  // requirement says "one or more images", and refusing a screenshot dropped beside three
  // photographs would be the keyword strategy leaking into the user's way.
  //
  // No ceiling, for merge's reason: the limit is what the device can hold, which intake
  // enforces in bytes (HW-02). Forty phone photographs and four hundred icons are the same
  // problem and a file count cannot tell them apart.
  Object.freeze({
    id: 'jpg-to-pdf',
    path: '/jpg-to-pdf',
    category: 'convert',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['jpg', 'png']),
    minimumDocuments: 1,
    maximumDocuments: 'unbounded',
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-112. The reverse direction, and a separate route from FR-113 (PDF to PNG) for keyword
  // coverage rather than because anything underneath differs — both are one rasteriser and a
  // format. `many-documents`, because a page is a file: the route hands back an image per
  // page, which is also what gives the mount its output bound.
  Object.freeze({
    id: 'pdf-to-jpg',
    path: '/pdf-to-jpg',
    category: 'convert',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    // One document, and the bound is the route's rather than the tool's (INV-5). Rendering
    // two documents to images is two runs with two sets of page numbers, and the page grid
    // the route shows has no reading for a second file.
    maximumDocuments: 1,
    outputShape: 'many-documents',
    structuredDataType: 'WebApplication',
  }),
  // --- Batch D: the four tools that transform the document as a whole (FR-116 to FR-121) ---
  //
  // FR-116. The first entry in the `secure` category, which the taxonomy has carried empty
  // since it was written — `categories.ts` argues for naming the whole specification's groups
  // up front, and this is that argument paying off rather than a category invented for one
  // tool.
  //
  // Exactly one document, for the reason split takes one: encryption is a property of a file,
  // and "protect these three documents with this password" is three operations with three
  // outputs rather than one. A visitor with three files runs it three times, which is the
  // honest shape; a route that accepted them and produced an archive would be a different tool.
  Object.freeze({
    id: 'protect-pdf',
    path: '/protect-pdf',
    category: 'secure',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-117, and LEG-04 is why the entry looks identical to the one above and the route does
  // not. Everything structural is the same — one PDF in, one PDF out, `secure` — and what the
  // route has to carry is prose: that the user must supply the password and must be authorised
  // to remove the protection. The registry holds no prose (INV-5, UI-11), so that lives in the
  // catalogue under `tool.unlock-pdf.*`, where a translation cannot drop it without failing to
  // compile.
  Object.freeze({
    id: 'unlock-pdf',
    path: '/unlock-pdf',
    category: 'secure',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-120. `edit` rather than `secure`: flattening is not a protection measure and must not be
  // presented beside the two tools that are. A flattened form cannot be edited by accident, but
  // nothing about it is confidential — the values are page content, and content is readable.
  Object.freeze({
    id: 'flatten-pdf',
    path: '/flatten-pdf',
    category: 'edit',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-121, and the only route in the client tier that reads the document before the user
  // presses anything — the fields have to show what the document says now, or "edit" is a word
  // for typing into four empty boxes. The read is not a tool and could not be one; see
  // `packages/tools-client/src/edit-metadata/edit-metadata.ts`, which argues it rather than
  // asserting it, and `apps/web/src/metadata/` for the worker that performs it.
  Object.freeze({
    id: 'edit-metadata',
    path: '/edit-metadata',
    category: 'edit',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),  // FR-119. Like edit-metadata, it reads before the user presses anything — the inputs are the
  // form's own fields — and the read goes through the shared read bridge in `apps/web/src/reads`
  // rather than a protocol of its own. `packages/tools-client/src/acroform` is the reader, and
  // the same reader is what the tool refuses with, so the two cannot disagree.
  Object.freeze({
    id: 'fill-pdf-form',
    path: '/fill-pdf-form',
    category: 'edit',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),  // FR-118. Two documents for the reason Add watermark takes two: a drawn or uploaded signature is
  // an image, and options must be plain data, so the image arrives as a second document sorted by
  // format. 'edit' rather than 'secure', because a picture of a signature secures nothing — the
  // route says so.
  Object.freeze({
    id: 'sign-pdf',
    path: '/sign-pdf',
    category: 'edit',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf', 'png', 'jpg']),
    minimumDocuments: 1,
    maximumDocuments: 2,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // --- Batch F: the tools that rewrite page content (FR-115, FR-122) -------------------------
  //
  // FR-122. 'secure' beside Protect and Unlock: what the user is protecting is the content they
  // remove, and the route is where somebody looking to keep information out of a document they
  // are sending will look. One document, for the reason Protect takes one: the regions are drawn
  // on one document's pages and mean nothing on another's.
  Object.freeze({
    id: 'redact-pdf',
    path: '/redact-pdf',
    category: 'secure',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-115. The first entry in 'optimise', carried empty since the taxonomy was written. One
  // document, because the size report is a sentence about one file: "4.2 MB to 1.1 MB" means
  // nothing summed over three.
  Object.freeze({
    id: 'compress-pdf',
    path: '/compress-pdf',
    category: 'optimise',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // --- Batch G: text out of a document, and pages in from a camera (FR-123 to FR-126) -------
  //
  // FR-123. The first entry in `extract`, carried empty since the taxonomy was written. One
  // document: the output is one file of text, and two documents' text run together is a file
  // nobody can tell apart again.
  Object.freeze({
    id: 'pdf-to-text',
    path: '/pdf-to-text',
    category: 'extract',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-124. `extract` beside PDF to text, and one document for the same reason. The output is
  // text too; what differs is that the structure is inferred, which the route says.
  Object.freeze({
    id: 'pdf-to-markdown',
    path: '/pdf-to-markdown',
    category: 'extract',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-125. Exactly two documents, and in order: the first is the earlier version, and
  // "removed" and "added" are only true in that direction. The output is one page — the side-by-
  // side view itself, as HTML — so `one-document`.
  Object.freeze({
    id: 'compare-pdf',
    path: '/compare-pdf',
    category: 'extract',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 2,
    maximumDocuments: 2,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-126, UI-03, HW-01. `convert` beside JPG to PDF, whose inputs it shares: what reaches the
  // tool is pictures, whether the camera took them or the user uploaded them where the camera was
  // refused. No ceiling on how many, for JPG to PDF's reason — the limit is what the device can
  // hold, which intake enforces in bytes (HW-02).
  Object.freeze({
    id: 'scan-to-pdf',
    path: '/scan-to-pdf',
    category: 'convert',
    tier: 'client',
    acceptedFormats: Object.freeze<FormatId[]>(['jpg', 'png']),
    minimumDocuments: 1,
    maximumDocuments: 'unbounded',
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // --- The server tier: Office documents to PDF (FR-202, FR-204, FR-206) -------------------
  //
  // `tier: 'server'` is what every difference on these routes is read from: the upload notice
  // in place of UI-09's claim (FR-200), an island that uploads instead of starting a worker,
  // and no `<noscript>` sentence saying the device does the work. The accepted formats are
  // the SRS's lists exactly, and the API's operation for each id accepts the same list — a
  // test in `apps/api` fails if they drift, because a route that offers a format the server
  // refuses is a picker that lets the user choose a file only to be told no after uploading it.
  //
  // One document each. The API takes one file per job, and a merged conversion of several
  // Word files is a different operation nobody has specified.
  Object.freeze({
    id: 'word-to-pdf',
    path: '/word-to-pdf',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['docx', 'doc', 'odt', 'rtf', 'txt']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  Object.freeze({
    id: 'excel-to-pdf',
    path: '/excel-to-pdf',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['xlsx', 'xls', 'ods', 'csv']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  Object.freeze({
    id: 'powerpoint-to-pdf',
    path: '/powerpoint-to-pdf',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['pptx', 'ppt', 'odp']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-208: a scanned PDF in, the same PDF out with an invisible text layer over each scanned
  // page. English and Urdu are recognised together, so there is no language option to get
  // wrong: the operator's configured languages are the ones used.
  Object.freeze({
    id: 'ocr-pdf',
    path: '/ocr-pdf',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-205: a PDF in, a presentation out, one slide per page. The first conversion *from* PDF,
  // and the only one OI-04 found the engine good enough for (docs/OI-04-findings.md). A PDF
  // whose every page is a scan is refused rather than turned into slides of pictures.
  Object.freeze({
    id: 'pdf-to-powerpoint',
    path: '/pdf-to-powerpoint',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-203: a PDF in, a spreadsheet out, one sheet per table. Tables are recognised by a
  // layout model rather than read from the file, because a PDF does not record them; the
  // route says plainly that how well it works depends on the document. A PDF with no table,
  // or every page a scan, is refused rather than answered with an empty workbook.
  Object.freeze({
    id: 'pdf-to-excel',
    path: '/pdf-to-excel',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-201: a PDF in, an editable Word document out. Its text arrives as paragraphs, headings,
  // lists and tables rather than as a page of positioned boxes, and the route says plainly that
  // the page's look is not kept. A PDF whose every page is a scan is refused.
  Object.freeze({
    id: 'pdf-to-word',
    path: '/pdf-to-word',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-210: a damaged PDF in, the same document rebuilt out: a new cross-reference table and
  // trailer, and every page that can still be read. What the damage destroyed is not invented
  // back, and the route says so.
  Object.freeze({
    id: 'repair-pdf',
    path: '/repair-pdf',
    category: 'optimise',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['pdf']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
  // FR-207: HTML in — a file, pasted markup, or the address of a page — and a PDF out. The
  // route offers an address only on a deployment whose allowlist names a site (SEC-06), and
  // says which; the file is what the registry knows about, since an address is not a format.
  Object.freeze({
    id: 'html-to-pdf',
    path: '/html-to-pdf',
    category: 'convert',
    tier: 'server',
    acceptedFormats: Object.freeze<FormatId[]>(['html']),
    minimumDocuments: 1,
    maximumDocuments: 1,
    outputShape: 'one-document',
    structuredDataType: 'WebApplication',
  }),
]);

/**
 * Find a tool by its identifier.
 *
 * Returns `undefined` rather than throwing. The callers are a route builder and a test,
 * both of which are better served by a value they can assert on than by an exception that
 * would have to be caught to say anything useful about what was missing.
 */
export function findTool(id: string): ToolRegistryEntry | undefined {
  return TOOL_REGISTRY.find((entry) => entry.id === id);
}

/** The tools in one category, in registry order. */
export function toolsInCategory(category: ToolCategory): readonly ToolRegistryEntry[] {
  return TOOL_REGISTRY.filter((entry) => entry.category === category);
}

/**
 * The media types a tool's route accepts, for the picker's filter and for what the route
 * advertises (UI-02).
 *
 * Derived from `acceptedFormats` rather than stored beside it. A tool whose declared media
 * types and accepted formats disagree is a picker that filters out a file the tool would
 * have taken, and storing both is what makes that possible.
 */
export function acceptedMediaTypes(entry: ToolRegistryEntry): readonly string[] {
  return mediaTypesFor(entry.acceptedFormats);
}

/**
 * The slugs that appear more than once in a set of entries.
 *
 * Exported because a test asserting "no two tools share a slug" against the real registry
 * can only ever pass — it is asserting that today's two entries are two entries. The
 * detection has to be callable with a registry that *is* broken for the test to mean
 * anything, so it is a function over its argument rather than a loop over the constant.
 *
 * Takes the id and the path, because they are two ways to collide and only one of them is
 * the one people think of. Two entries with distinct ids and the same path generate two
 * documents at one address, and the second quietly wins.
 */
export function duplicateSlugs(
  entries: readonly Pick<ToolRegistryEntry, 'id' | 'path'>[],
): readonly string[] {
  const seen = new Set<string>();
  const duplicated = new Set<string>();

  for (const entry of entries) {
    for (const value of [entry.id, entry.path]) {
      if (seen.has(value)) duplicated.add(value);
      seen.add(value);
    }
  }

  return [...duplicated];
}
