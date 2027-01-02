/**
 * Which tools exist — INV-5, FR-500.
 *
 * A leaf within a leaf. This file holds the identifiers and nothing else, because two
 * things need them and each would otherwise have to import the other: the registry
 * entries in `tools.ts` reference string identifiers from the catalogue, and the
 * catalogue's identifiers are built per tool from this list. Splitting the ids out is what
 * keeps that a line rather than a cycle (`import/no-cycle` is an error).
 *
 * ## Why this is not `ToolId`
 *
 * `ToolId` in `../tool/contract.ts` is the identifier a tool *module* declares, and it is
 * a bare `string`. `RegisteredToolId` is the set of tools the *product* ships. The two are
 * deliberately different sets today: the contract's alias is open so that a test can
 * declare a throwaway module, and a server-side equivalent (FR-601) or a programmatic
 * caller can name an operation without the browser's route table having an opinion.
 *
 * This list is the closed one, and it is what routes, navigation, the sitemap and
 * per-route metadata are generated from. Narrowing `ToolId` to it is a worthwhile change
 * when there are enough tools for the mismatch to cost something; doing it at one tool
 * would rewrite every existing test fixture to buy nothing.
 */

/**
 * Every tool, in the order the product presents them.
 *
 * Two entries. The other thirty-nine are specified and not yet built, and listing an id
 * before the tool behind it exists would make this file assert something false — INV-5
 * says the registry is the single source of truth for which tools exist, not for which
 * tools are planned. `docs/SRS.md` is the register of the plan.
 */
export const TOOL_IDS = [
  'merge-pdf',
  'split-pdf',
  // Batch A: the four tools that share a page-selection interface (FR-103 to FR-106). They
  // are four entries rather than one because people search for them separately, which is the
  // whole of DC-02 — "remove pages from pdf" and "extract pages from pdf" are different
  // queries for what is, in code, one line's difference.
  'remove-pages',
  'extract-pages',
  'organize-pages',
  'rotate-pages',
  // Batch B: the four tools that place something onto a page (FR-107 to FR-110). Crop sits
  // with Batch A's category because it is a page operation; the other three are `edit`.
  'crop-pdf',
  'add-page-numbers',
  'add-watermark',
  'add-header-footer',
  // Batch C: the four tools that convert between PDF pages and images (FR-111 to FR-114).
  'jpg-to-pdf',
  'pdf-to-jpg',
  // Batch D: the four tools that transform the document as a whole rather than page by page
  // (FR-116, FR-117, FR-120, FR-121). The first two are the first tools in the product not
  // built on pdf-lib — AES-256 is beyond it — and reach the PDF structure capability through
  // `packages/tools-client`'s one dynamic import, which is what keeps 355KB of WebAssembly off every other route
  // (FR-501).
  'protect-pdf',
  'unlock-pdf',
  // The other two of Batch D stay on pdf-lib: flattening and metadata are page-tree and
  // catalogue work, which is what pdf-lib is for, and neither route loads the structure engine.
  'flatten-pdf',
  'edit-metadata',
  'fill-pdf-form',
  'sign-pdf',
  // Batch F: the two tools that rewrite page content rather than add to it. Both rasterise
  // through the Batch C page renderer, and Redact (FR-122) is the safety-critical one: it
  // replaces a redacted page with a picture of itself, because covering text removes nothing.
  'redact-pdf',
  'compress-pdf',
  // Batch G: the last four client tools (FR-123 to FR-126). The three that read text stand on
  // `text/` in `packages/tools-client`, which reads the text layer with pdf.js; the fourth turns
  // camera pictures into pages.
  'pdf-to-text',
  'pdf-to-markdown',
  'compare-pdf',
  'scan-to-pdf',
  // The first server-tier tools (FR-202, FR-204, FR-206). Office documents cannot be converted
  // in a browser at any weight the user profile survives (SRS Appendix C), so these upload the
  // file, which the route discloses (FR-200). Each id is also the name of the operation the
  // API runs, and `apps/api` asserts the two agree.
  'word-to-pdf',
  'excel-to-pdf',
  'powerpoint-to-pdf',
  // FR-208. Recognition runs Tesseract, which has no browser build at a weight the user profile
  // survives, so the scan is uploaded like an Office document is.
  'ocr-pdf',
  // FR-205. The first conversion from PDF to an office format; OI-04 settled that LibreOffice's
  // output is fit for slides, where it was not for Word (docs/OI-04-findings.md).
  'pdf-to-powerpoint',
  // FR-203. Tables read by a layout model (Docling) in an image of its own, and written as a
  // spreadsheet by `packages/engines`; OI-04 found every figure of its test report right.
  'pdf-to-excel',
  // FR-201. The same layout model reflows the PDF, and LibreOffice imports the result as a Word
  // document; OI-04 found LibreOffice's own PDF import gives text boxes, not an editable document.
  'pdf-to-word',
  // FR-210. qpdf rebuilds the cross-reference table on the server, as it does for the browser
  // tier's structure operations; a damaged file is the one input no browser tool can open.
  'repair-pdf',
  // FR-207. A headless browser prints the page, in a job container with no network; every
  // request the page makes is fetched, or refused, by an allowlist outside it (SEC-06).
  'html-to-pdf',
] as const;

/** A tool the product ships. */
export type RegisteredToolId = (typeof TOOL_IDS)[number];
