# Duplication between Merge PDF and Split PDF

What two real tools have in common, where each shared piece belongs, and what its interface
should be. Analysis only: nothing in this document has been implemented, and nothing in it
should be implemented from this document alone without the pull request that does it naming
the requirement it serves.

> **Status, P7.** The kernel has been extracted and both tools migrated onto it. What was
> done, what was deliberately not done, and where each entry stands is in
> [What was done about it](#what-was-done-about-it) at the foot of this page. The analysis
> above and below is left as it was written, because a record that is edited to match the
> outcome stops being evidence of what the outcome was decided from.

Split PDF (FR-102) was built deliberately standalone. It shares no code with Merge PDF
(FR-101): its error classifier is a copy, its fixtures are a copy, its island is a rewrite,
and its archive packer overlaps one in `packages/ui` that it is forbidden to import. That was
the point. An abstraction derived from one example is a guess; derived from two it is a
measurement, and the second tool was chosen for how much it differs — many outputs instead of
one, options that change the output count, and a progress shape that cannot be determinate at
the start.

**The report is not short, which is the answer to the question the exercise was asking.**
Eighteen distinct pieces, of which five are byte-for-byte identical code and four are
genuinely structural — they are about where a boundary is drawn, not about repeated typing.
Had split come back with three cosmetic entries, the conclusion would have been that it was
too close to merge to learn anything from and that a different second tool was needed. It did
not.

---

## What was measured

Comments stripped, blank lines removed, the remaining lines compared as sets. Approximate by
construction — identical lines are not the same as identical logic — but it is a floor
rather than an impression.

| Pair | Lines | Lines | Identical | Share |
| --- | --- | --- | --- | --- |
| `merge-pdf/errors.ts` → `split-pdf/errors.ts` | 43 | 43 | 43 | **100%** |
| `merge-pdf/fixtures.ts` → `split-pdf/fixtures.ts` | 42 | 174 | 40 | **95% of merge's** |
| `MergePdfTool.tsx` → `SplitPdfTool.tsx` | 178 | 282 | 117 | 41% of split's |
| `ui/ResultDelivery.tsx` → `split/SplitResult.tsx` | 60 | 56 | 27 | 48% of split's |
| `merge-pdf.test.ts` → `split-pdf.test.ts` | 406 | 834 | 175 | 21% of split's |
| `ui/deliver.ts#zipOf` → `split-pdf/archive.ts` | 49 | 35 | 10 | 28% of split's |

Two numbers are worth stating plainly. The pdf-lib error classifier is **identical in every
line of code** and differs only in its documentation. Split's fixtures contain **every line**
of merge's except an `import` statement and one array literal.

---

## The duplications

Ordered by how much they cost to leave alone, not by size. "Belongs in" is constrained by the
dependency table in [eslint.config.mjs](../eslint.config.mjs): `packages/tools-client` may
import `packages/core` and nothing else (INV-1), and `packages/core` and `packages/config` are
leaves.

| # | Duplicated logic | What it does | Belongs in | Interface it should have |
| --- | --- | --- | --- | --- |
| D-1 | **pdf-lib failure classifier** — `merge-pdf/errors.ts`, `split-pdf/errors.ts` | Maps what pdf-lib throws to a kind from the taxonomy by matching message fragments, because its error classes do not survive `instanceof` in its published build. Decides an unrecognised failure by *phase*, not by message. | `packages/tools-client/src/pdf-lib/errors.ts` — a sibling module inside the package, not a new package. It must name pdf-lib, so it cannot go in `packages/core`; it runs in the browser, so it cannot go behind `packages/engines`. An intra-package import is not an internal-package import, so INV-1 still holds. | Unchanged: `classifyPdfLibFailure(thrown: unknown, phase: DocumentPhase): ToolError`. The fragment table and `DocumentPhase` move with it. One place to update when a pdf-lib upgrade rewords a message, instead of two that silently disagree. |
| D-2 | **pdf-lib load and save, abort-aware** — both tools | `PDFDocument.load(bytes, { throwOnInvalidObject: true })`, re-check `ctx.signal` because `throwIfAborted` cannot catch an abort that landed mid-await, then classify. And on save: `RangeError` → `OutOfMemory` at `assemble`. | `packages/tools-client/src/pdf-lib/document.ts`, beside D-1. | `loadDocument(bytes: FileContent, ctx: ToolContext, phase: DocumentPhase): Promise<PDFDocument>` and `saveDocument(doc: PDFDocument, ctx: ToolContext): Promise<Uint8Array>`, both throwing `ToolErrorException`. The two load options are the load-bearing part: `ignoreEncryption` off and `throwOnInvalidObject` on are decisions with a paragraph of reasoning each, and a third tool that omits one silently returns a damaged document. |
| D-3 | **Document fixtures** — `merge-pdf/fixtures.ts`, `split-pdf/fixtures.ts` | Builds the smallest file exhibiting one property: valid, encrypted, not-a-PDF, empty, header-only, truncated. Plus `pageWidthsOf` to read a result back. | `packages/tools-client/src/pdf-lib/fixtures.ts`, test-only and reachable only from test files. | The same functions. What is shared is the **format**, not the operation: "a truncated PDF" means the same thing to all forty-one tools, and each one writing its own is how two tools come to disagree about what truncated means. Split's outline builders (`withOutline`, `withCyclicOutline`) stay with split until a second tool reads an outline. |
| D-4 | **Output-name derivation** — `merge-pdf.ts#suggestedName`, `split-pdf.ts#stemOf` | Strips a case-insensitive `.pdf`, trims, falls back to `document` when nothing is left. Six identical test cases in each suite. | `packages/core`, beside `asFileName` in `errors/forbidden.ts` — which is already the one place that knows a file name is a branded thing. | `stemOf(name: FileName): string`, plus `derivedName(stem: string, parts: readonly string[], extension: string): FileName`. Every tool in FR-100 produces a file whose name comes from the input's, so this is forty-one callers, not two. |
| D-5 | **Accepted-format contract check** — both tools | Re-checks `document.format` against the tool's own list and refuses with `UnsupportedFormat{detected, accepted}`. Deliberately not trusting the registry, because the server equivalent and the programmatic interface (FR-601) do not go through it. | `packages/core/src/tool`, beside the contract that creates the obligation. | `checkAcceptedFormats(documents: readonly InputDocument[], accepted: readonly FormatId[]): ToolError \| undefined` — returning, not throwing, matching the convention `classifyDocumentFailure` and the intake checks in `packages/ui/src/intake/validate.ts` already follow. |
| D-6 | **Document-count check** — both tools | Refuses the wrong number of inputs with `InvalidInput{file-selection}`. Merge refuses zero; split refuses anything but one. | `packages/core/src/tool`, beside D-5. | `checkDocumentCount(documents, bounds: { min: number; max?: number }): ToolError \| undefined`. **This exposes a gap in the registry**: `ToolRegistryEntry` carries `minimumDocuments` and no maximum, so "split takes exactly one file" is expressible in the tool and not on the route. Intake on `/split-pdf` therefore relies on the island replacing the selection rather than on a declared bound. The registry should carry both. |
| D-7 | **The island's run sequence** — `MergePdfTool.tsx`, `SplitPdfTool.tsx` | 117 identical lines: construct the worker, read the files, re-check the abort, call `runToolInWorker`, switch on `completed`/`aborted`/`failed`, clear progress, keep the selection on failure, reset. | `apps/web`, as a hook — **not** `packages/ui`. It constructs a `Worker` from a module URL, and `packages/ui` must not know what a bundle is. | `useToolRun<TOptions>({ createWorker, deadlines }): { phase, progress, error, cancelled, output, start(input, options), cancel(), reset() }`. The largest single saving here, and the one with the most behaviour in it that is easy to get subtly wrong — the abort check between reading and running exists because a transfer detaches the caller's buffers, and a third island that omits it loses the user's selection on cancel. |
| D-8 | **Rejection list** — both islands | Heading, a mapped `ErrorNotice` per rejected file, a dismiss button. Identical markup and identical keying by `name:kind`. | `packages/ui`. Pure presentation over props. | `<RejectionList rejections={readonly Rejection[]} onDismiss={() => void} />`. |
| D-9 | **Result delivery** — `ui/ResultDelivery.tsx`, `split/SplitResult.tsx` | Lists finished documents, downloads one, downloads all, starts over. Split needed its own only because `ResultDelivery` hardcodes `result.summary`, which reads "Merged {count} files into one document". | `packages/ui`, parameterised over its words rather than copied. | `<ResultDelivery documents onStartOver strings={{ heading: StringId; summary: StringId; download: StringId; downloadAll: StringId; startOver: StringId }} summaryParams?: StringParams />`. Taking `StringId`s as props is already the pattern the action label uses (`actionLabelId`), so this is applying an existing convention rather than inventing one. |
| D-10 | **ZIP packaging** — `ui/deliver.ts#zipOf`, `split-pdf/archive.ts#packArchive` | Packs documents into a stored (uncompressed) ZIP via fflate. Two **different** disambiguation rules: `zipOf` prefixes an ordinal only on a name collision; `packArchive` prefixes a padded ordinal to every entry so a folder sorts back into page order. | Neither of the packages it is in now. A new leaf, `packages/archive`, depending on fflate only, importable by both `tools-client` and `ui` — which needs a line in the `ALLOWED` table. | `packArchive(entries: readonly { name: string; bytes: Uint8Array }[], options: { readonly naming: 'as-given' \| 'ordinal-prefixed' }): Promise<Uint8Array>`. The two rules are both right for their caller, so the option is real, not a compromise. **Resolve first:** whether the ordinal belongs in the archive's entry names or in the suggested names the tool already produces — doing both, as today, yields `1-report-1-1-2.pdf`. |
| D-11 | **Page-range parsing and validation, split across two packages** — `apps/web/.../ranges.ts`, `split-pdf/options.ts` | `parsePageRanges` decides whether typed text is a list of ranges. `rangeIsValid` decides whether those ranges name pages the document has. Both produce `InvalidInput{page-range}`. | `packages/core`. It is a leaf and needs no dependency for this, and FR-103 (remove pages), FR-104 (extract pages), FR-106 (rotate) and FR-122 (redact) all need the same parser. | `PageRange`, `parsePageRanges(text: string): readonly PageRange[] \| undefined`, `rangeWithin(range: PageRange, pageCount: number): boolean`, `expandRange(range: PageRange): readonly number[]`. The **split across packages stays** even after extraction, and deliberately: the text is parsed on the main thread because a typo is not worth a 166KB worker download, and the bounds are checked in the worker because only it has the page count. One parser, two call sites, one error kind. |
| D-12 | **Tool test harness** — both suites | `document_`, `inputOf`, `recordingContext`, `refusalOf`. Identical, and `refusalOf` carries real reasoning: it never rethrows, because a bare `throw` in `packages/tools-client` is a lint error. | `packages/tools-client/src/testing/harness.ts`, test-only. | The same four functions, with `refusalOf` generic over options: `refusalOf<TOptions>(tool: ToolModule<TOptions>, input: ToolInput, options: TOptions): Promise<ToolError>`. |
| D-13 | **INV-1 and INV-6 proof blocks** — both suites | ~60 verbatim lines per suite: strip comments, scan for forbidden imports, network names, storage names; then stub `fetch`/`XMLHttpRequest`/`WebSocket`/`EventSource`/`sendBeacon` and assert an empty call list. Definition-of-done items 6 and 8 require these of **every** FR-100 tool. | `packages/tools-client/src/testing/invariants.ts`, test-only. | `describeToolInvariants({ directory: string, run: () => Promise<unknown> })`, called once per tool, generating both blocks. Thirty-nine tools still to come, each owing this proof: copied by hand it will be weakened by hand. |
| D-14 | **Worker entry point** — `merge-pdf.worker.ts`, `split-pdf.worker.ts` | Silence third-party logging, then `serveToolModule(tool, self)`. Differs in one identifier. | **Stays duplicated.** A bundler needs a statically analysable module per worker for `new URL(..., import.meta.url)` to emit a separate chunk, which is FR-501. Collapsing it would put every engine in one chunk and lose per-route weight. | None. What it needs is not an abstraction but the assertion already added to [routes.test.ts](../apps/web/src/routes.test.ts): each island names its own worker, and each worker serves the tool it is named for. An island pointing at the wrong worker compiles, builds, and silently runs the other tool. |
| D-15 | **Island mounting and per-tool props** — `[tool].astro` | Two `tool.id ===` branches, each mounting a different component with a different prop set. The one thing INV-5 says a new tool should not touch, and it does. | `apps/web/src/islands/registry.ts`. The mapping cannot live in `packages/core`: a leaf that imports no internal package cannot name a Preact component. | `Record<RegisteredToolId, { readonly Component: ComponentType<never>; readonly props: (tool: ToolRegistryEntry, config: Config) => Record<string, unknown> }>`, with each entry owning how its own props are built from configuration — because merge needs `minimumDocuments` and split needs `maxOutputDocuments`, and a common prop shape would be the union of every tool's needs. Plus a test that every client-tier registry entry has an entry. **This is the structural finding, not a tidying one:** INV-5's claim that adding a tool touches no routing code is true of paths, metadata, navigation and the sitemap, and false of the island. Either the registry gains an indirection it can express, or the invariant should say so. |
| D-16 | **Shared UI strings that are actually merge's words** — `packages/core/src/strings/ids.ts` | `UiStringId`'s comment says these are "shared across tools rather than keyed per tool, because the words do not change with the operation". For `selection.heading` ("Files to merge"), `result.summary` ("Merged {count} files into one document") and `progress.stage.assemble` ("Building the finished file", singular) they do. Split declared a parallel `SplitUiStringId` group rather than reword merge's. | `packages/core/src/strings`. | Two groups, not three. `UiStringId` keeps only genuinely operation-independent text (`action.cancel`, `rejection.*`, intake). Interface copy that varies by tool becomes `tool.${RegisteredToolId}.ui.*`, derived from `RegisteredToolId` exactly as `ToolContentStringId` already derives twenty-one keys — so a new tool produces missing-key compile errors in `en.ts` instead of rendering another tool's sentence. |
| D-17 | **Where a limit lives** — registry vs config vs options | Merge's input bound is `minimumDocuments` on the registry entry, baked into the route at build time. Split's output bound is `WEB_CLIENT_MAX_OUTPUT_DOCUMENTS` in the environment, read by the route, passed as a prop, then passed to the tool as an option. Both are limits; they travel by two different routes. | A decision, not a module. | Input arity is a structural fact about the tool and belongs on the registry entry (`minimumDocuments`, `maximumDocuments`). Output bounds depend on the device and belong in `packages/config` (DC-09 requires runtime change). The thing to make consistent is that a tool receives both the same way: as options, assembled by the island registry in D-15. |
| D-18 | **The front page borrows a tool's words** — `index.astro` | Takes its `<title>` and meta description from `tool.merge-pdf.*`, which was defensible with one tool and is now Merge PDF standing in for the site. | `packages/core/src/strings`, once somebody decides what the front page is. | Its own catalogue keys. Recorded here because the second tool is what made it wrong, not because it is duplication in the same sense as the rest. |

---

## What is *not* duplicated, and must not be abstracted over

Half the value of a second example is the evidence against a shared shape. These have no
counterpart in merge and should not acquire one speculatively:

- **Outline reading** ([bookmarks.ts](../packages/tools-client/src/split-pdf/bookmarks.ts), 281
  lines). Four destination encodings, a name tree, two loop bounds against malformed
  documents. Merge never asks the document a question. It belongs in the pdf-lib module of
  D-1 **when a second tool reads an outline** — FR-124 (PDF to Markdown) plausibly will — and
  not before.
- **The plan** ([options.ts](../packages/tools-client/src/split-pdf/options.ts)). Resolving
  modes and a page count into a list of pieces. Merge has no plan: its output is its input,
  in order. The `SplitPiece` shape may generalise to FR-103 and FR-104, which also select
  pages — that is the next tool's evidence to supply, not this one's to guess.
- **A discriminated options union.** Merge's options are `NoOptions`. Split's are three
  shapes, one per mode, so that a mode cannot be chosen without the thing it needs. There is
  no common options base to extract and inventing one would be inventing a constraint.
- **The progress shape.** Merge is determinate from the first report because it knows its
  total before reading a byte. Split's first report is indeterminate and becomes determinate
  only after the parse. Both are `ToolProgress` as written. The contract needed no change for
  the second tool, which is the strongest single piece of evidence in this document that the
  contract in `packages/core` is right.
- **The form.** Mode radios, a range field, an interval field, delivery radios. Merge has one
  button. Nothing to share until a third tool has options.

---

## What the exercise showed about the invariants

Four of the six were exercised by a second tool. Three held without modification.

- **INV-1 held, and did work.** A tool is `(buffers, options) => buffers`, and split's options
  — three plain-data shapes crossing `postMessage` — needed no change to `PlainOptions`. The
  restriction is also what forces D-10: `packages/tools-client` cannot import `packages/ui`,
  so the ZIP packer could not be reused, and the boundary thereby pointed at where the code
  actually belongs. That is a lint rule doing design work rather than obstructing it.
- **INV-6 held, with one judgement recorded.** A bookmark title is document metadata and is
  used in a suggested output name. The reasoning is in
  [`fileLabel`](../packages/tools-client/src/split-pdf/options.ts): a suggested name goes to
  the user's own save dialog, exactly as the input file name already does, nothing is
  transmitted, and the `FileName` brand is what makes it unable to reach a log or an error
  detail. A test asserts a title never appears in a refusal. Flag on review if that trade is
  not wanted; the alternative is numbered pieces and no recognisable chapter names.
- **INV-4 held.** The output cap is a variable in `.env.example`, validated in
  `packages/config` with bounds, and reaches the tool as an option. No new literal.
- **INV-5 is the one that bent.** See D-15. Paths, titles, descriptions, canonical URLs,
  structured data, navigation and the sitemap were all generated from the registry entry, and
  a third tool changes none of them. Mounting the island was not, and could not be. The
  invariant's wording ("adding a tool touches no routing code") is not quite true as stated.

Two gaps in the error taxonomy surfaced and were *not* worked around:

- There is no kind for **"this document has not got the structure this mode needs"**. Split at
  bookmarks on a document with no bookmarks is reported as `InvalidInput{page-selection}`,
  which renders as "The page selection you entered isn't valid" — and the user entered
  nothing. The interface compensates by explaining what bookmarks are before the mode is
  chosen. The honest fix is a taxonomy conversation, which the taxonomy's own comment says is
  the required route; a local addition is exactly what it forbids.
- `InputExpectation` has no value for **"too many outputs"**. The cap refusal is attributed
  per mode to whatever the user controls — the range list, the interval, or the document —
  which is defensible and is not the same as being right.

---

## Suggested order

Not a plan, and nothing here is more than a day apart from the others. Ordered by evidence,
so that each step is taken on two examples rather than one.

1. **D-1, D-2, D-3** — the pdf-lib module. Identical code, a shared corpus, and the only
   entries where leaving the duplication costs correctness rather than typing: a reworded
   pdf-lib message has to be fixed twice, and the second copy is the one that gets missed.
2. **D-13, D-12** — the testing module. Thirty-nine tools still owe the INV-1 and INV-6
   proofs, and a proof that is copied by hand is weakened by hand.
3. **D-7, D-8, D-9** — the island hook and the two components. The largest line saving, and
   the behaviour most easily got subtly wrong.
4. **D-15, D-16, D-17** — the island registry, the per-tool string keys, and where a limit
   lives. These are decisions about the invariants rather than refactors, and they should be
   taken together with whoever owns INV-5. *All three are now closed; see the outcomes
   below, and note that two of the three were resolved differently from the sketch.*
5. **D-4, D-5, D-6, D-11** — the small shared helpers in `packages/core`. Cheap, and each one
   has more callers coming than it has now.
6. **D-10** — the archive package. Blocked on the naming question in its row: resolve whether
   the ordinal belongs in the archive or in the suggested name before extracting anything.


---

## What was done about it

P7, acting on this report. Both tools were migrated onto the extracted kernel and both got
smaller; neither grew, and no special case was added to the kernel to accommodate either.

### Lines, before and after

Measured on the files each tool owns, with comments and blank lines stripped for the second
figure. Total lines are given too because the documentation is part of the work, but the
code figure is the one the claim rests on.

| | before, total / code | after, total / code | code |
| --- | --- | --- | --- |
| Merge PDF, tool module | 506 / 185 | 173 / 72 | **−61%** |
| Split PDF, tool module | 1,507 / 654 | 1,077 / 509 | **−22%** |
| Merge PDF, island | 253 / 178 | 184 / 120 | **−33%** |
| Split PDF, island | 585 / 358 | 356 / 246 | **−31%** |

Split's tool module moves least, and the reason is in this report: 146 of its 509 remaining
code lines are [bookmarks.ts](../packages/tools-client/src/split-pdf/bookmarks.ts), which
"What is *not* duplicated" says must not be abstracted over until a second tool reads an
outline. Excluding it, split's own code falls from 508 to 363, −29%. The file that moved
most is its fixtures: 174 code lines to 130, because the corpus was the format's and not
the tool's.

### Entry by entry

| # | Outcome |
| --- | --- |
| D-1 | **Done**, as specified. `packages/tools-client/src/pdf-lib/errors.ts`. |
| D-2 | **Done**, as specified. `pdf-lib/document.ts`. |
| D-3 | **Done**, as specified. `pdf-lib/fixtures.ts`; split's outline builders stayed. |
| D-4 | **Done, with one change.** `stemOf` takes the format rather than guessing from the last dot — FR-111 strips `.jpg`, FR-201 strips `.pdf`, and a guess turns `report.v2` into `report`. `extensionFor` came with it, built from `FormatId`, which removed the exempted extension literal that was otherwise due to be written forty-one times. |
| D-5 | **Done**, as specified. `packages/core/src/tool/checks.ts`. |
| D-6 | **Closed.** `checkDocumentCount` with `DocumentBounds` as sketched, and the registry gap the entry identified is now shut: `ToolRegistryEntry` carries `maximumDocuments`, typed `number \| 'unbounded'` so that saying "no ceiling" is a decision rather than an omitted line. Declaring it was the smaller half. Intake enforces it — `checkSelectionCount` in `packages/ui`, run before any byte is read — so a drop of five files on `/split-pdf` returns one acceptance and four rejections the interface already knows how to render, where it used to return five acceptances the island reduced to the first in silence. The bound reaches the pre-rendered markup as well: `/merge-pdf` ships `<input multiple>` and `/split-pdf` does not. The route bound and the contract bound stay separate and are documented as such — merge's route asks for two documents (FR-101) while `mergePdf` accepts one, because one document merges to a copy of itself and FR-601 callers may legitimately ask for that. |
| D-7 | **Done, in a different package.** `packages/ui/src/run/`, not `apps/web`. The objection was that it constructs a `Worker` from a module URL — it does not: like `runToolInWorker`, it takes the factory as a parameter and names no `Worker`, URL or `import.meta`. The island still owns the bundle. Split into `runTool`, a plain function holding every decision, and `useToolRun`, a thin state wrapper — because this project installs no DOM renderer, and the most error-prone code in the system was untested for that reason. `run.test.ts` now covers it, the abort check between reading and running included. |
| D-8 | **Done**, as specified. `packages/ui/src/rejection/RejectionList.tsx`. |
| D-9 | **Done**, as specified, plus an `onDownloadAll` override: split delivering `files` loops over the downloads rather than packing a ZIP, because packing them at the last moment would undo the delivery choice the user made. |
| D-10 | **Done, and the open question closed.** `packages/archive`, as suggested. **The ordinal belongs in the suggested name the tool produces, and the packer adds none** — `delivery: 'files'` has no archive at all and those pieces have to sort in the user's downloads folder just as much, so an ordinal living in the packer exists on only one of the two delivery paths. What stays in the packer is collision disambiguation, which is a property of the set rather than of any document. The `{ naming }` option was therefore not created. Reasoning in [zip.ts](../packages/archive/src/zip.ts). |
| D-11 | **Done, with one rename.** `packages/core/src/pages/ranges.ts`. `expandRange` is `pageIndicesOf`: every caller feeds a zero-based API, every user counts from one, and the sketched name said neither. The split across two call sites stays, deliberately, for the reason the entry gives. |
| D-12 | **Done**, as specified, with `refusalOf` generic over the options. It returns `undefined` rather than failing the test itself, so each suite says what it expected. |
| D-13 | **Done**, as specified. `describeToolInvariants({ directory, shared, run, refuse })`. `shared` is new: the modules under `pdf-lib/` are scanned too, because a shared module that reached for `fetch` would break every tool built on it at once. |
| D-14 | **Left alone**, as the entry says it should be. |
| D-15 | **Done, in a shape the entry did not expect.** The sketched `Record<RegisteredToolId, { Component, props }>` was written first and the build refused it: Astro resolves a `client:*` directive from the imports of the template carrying it, so a component arriving from a TypeScript table fails with `NoMatchingImport`. What does resolve dynamically is an Astro component, so the mapping is a directory — one `.astro` file per client tool under `apps/web/src/islands/mounts`, named for its slug, each holding its own directive beside its own import and assembling its own props. `[tool].astro` calls `mountFor(tool.id)` and names no tool. The decision the entry asked for was taken the way it proposed (the registry gained the indirection, the invariant was not weakened) at a cost it did not anticipate: the `.astro` blind spot grows by a file per tool rather than shrinking, and `routes.test.ts` covers the mounts in place of a graph rule. |
| D-16 | **Closed, as three groups rather than two.** `UiStringId` keeps only the text that describes a component's mechanics — intake, the selection controls, cancel, the reading stage, the download buttons — and the six slots where a shared component renders a sentence about the operation are now `tool.${RegisteredToolId}.ui.*`, derived from `TOOL_UI_SUFFIXES` exactly as the content keys are derived from `TOOL_CONTENT_SUFFIXES`. `SelectionList` takes a `headingId`, `ProgressReport` takes a `StringId` per `ToolStage`, and each island is handed one `toolId` in place of the `actionLabelId` it used to get, from which `packages/ui` derives all four. The entry asked for two groups and there are three: split's options form — three ways to divide a document, the inputs each needs, how the pieces come back — is one tool's vocabulary with no counterpart anywhere, and forcing `tool.merge-pdf.ui.mode.bookmarks` into existence to make the shape uniform would be inventing a sentence to satisfy a type. So the rule the three follow is the namespace, not the count: anything specific to one tool is keyed under `tool.<id>.`, and whether it is a product of tools and slots depends on whether the component rendering it is shared. Those keys moved from `split.*`, a parallel top-level group that read like a second shared namespace, and three casts of the form `` t(`split.mode.${candidate}` as StringId) `` went with them — a cast manufactures a key the catalogue has never heard of as happily as a correct one. Two of split's keys override a shared default instead of filling a gap, which is what keeps the third group small: `toolResultStrings` takes overrides, so a tool with a better word for its own route supplies one and every other tool keeps the shared sentence. `registry.test.ts` asserts the six slots exist and carry words for every entry, and that each tool's two plural summaries are two distinct sentences that both count — the failure this prevents is "Split into 1 files", which is visible only to the user who split one page. |
| D-17 | **Closed.** The decision is taken and recorded on the registry: `outputShape` says whether a tool produces one document or as many as its options ask for, and the island mount is given an output bound exactly when it says the latter — asserted in `routes.test.ts`, in both directions, so the correspondence is enforced rather than coincidental. Output bounds stay in `packages/config` (DC-09) and input arity stays on the entry, as the entry proposed. `maximumDocuments` landed with D-6, so input arity is wholly on the entry and output bounds wholly in configuration, which is what this entry proposed. The second half is now done too: `mergePdf` takes `minimumDocuments` as an option, assembled by the mount from the registry entry, so both kinds of limit reach a tool the same way. The option is optional where the registry field is required, and the asymmetry is the point — an omitted registry maximum would mean "accept anything", while an omitted caller minimum means "no policy of my own", which falls back to the operation's own floor of one. FR-101's "two or more" is the route's product decision and now travels as one; "there is no merging of nothing" is the operation's definition and stays in the tool. |
| D-18 | **Done.** The index has four catalogue keys of its own (`site.*`) and groups the registry by `category`, so it no longer competes with Merge PDF's route for Merge PDF's search-result title. |

### What was added that this report did not ask for

The analytics hook. The brief that commissioned this work listed it as part of the kernel,
and the classification half already existed — `toAnalyticsClass` says what *sort* of thing a
failure was (FR-703) — with no counterpart for a run that succeeded and nowhere to send
either. [`ToolRunEvent`](../packages/core/src/analytics/events.ts) is that counterpart, and
`runTool` emits one per run at the point an outcome settles. No transport, no consent gate,
no identifier: FR-722 to FR-724 belong to a collector, and what is hard to change once
forty-one tools emit it is the shape of the event.

FR-720 caught a field during the writing of it. `tool` was typed `ToolId`, which is a bare
`string` and therefore somewhere a file name fits, so `ContainsForbidden` condemned the whole
event. It is `RegisteredToolId` now.

### What the contract was asked to absorb, and did

"Progress aggregation across multiple inputs" was the part of the brief most likely to
expose a wrong contract, because this report's strongest finding is that `ToolProgress`
needed no change for a second tool whose progress shape is the opposite of the first's.

It needed no change for this either. Reading the files is the one part of a run the bridge's
deadlines do not cover, and both islands reported it as a single indeterminate blip however
many files there were. It is now determinate over several files and indeterminate over one —
a rule about the data, not an accommodation of either tool: a sequence of one has no
measurable progress through it, which is the same reasoning `ToolProgress` already applies
when it says a determinate report of nothing is indeterminate. Merge with one file and split
with one file get the same report, because they are the same situation.

### The one invariant this change amended

**INV-1 was widened, narrowly.** It was written as "a tool may import `packages/core` and
nothing else internal". A tool may now also import `packages/archive`, whose own allowance is
core alone.

It is an amendment and is flagged as one. The alternative was putting a compression library
inside `packages/core`, which would give every consumer of the contract — `apps/api`
included — a dependency on fflate, and `packages/core`'s whole identity is a leaf with none.
The harm INV-1 guards against is a tool acquiring a dependency on a UI, an app or anything
server-side, and `packages/archive` is none of those: it has no DOM, runs anywhere, and does
not stop a tool moving to the server tier (FR-601).

Three things bound it, so that it does not grow by precedent: the row in
[scripts/boundaries.mjs](../scripts/boundaries.mjs), the `inv-1-archive-stays-a-leaf` rule in
[.dependency-cruiser.cjs](../.dependency-cruiser.cjs), and an assertion in
`describeToolInvariants` that `packages/archive` has acquired no imports of its own.
