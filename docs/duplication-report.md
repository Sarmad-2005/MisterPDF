# Duplication between Merge PDF and Split PDF

What two real tools have in common, where each shared piece belongs, and what its interface
should be. Analysis only: nothing in this document has been implemented, and nothing in it
should be implemented from this document alone without the pull request that does it naming
the requirement it serves.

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
   taken together with whoever owns INV-5.
5. **D-4, D-5, D-6, D-11** — the small shared helpers in `packages/core`. Cheap, and each one
   has more callers coming than it has now.
6. **D-10** — the archive package. Blocked on the naming question in its row: resolve whether
   the ordinal belongs in the archive or in the suggested name before extracting anything.
