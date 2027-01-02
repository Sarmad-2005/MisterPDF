# MisterPDF

Browser-first document tools platform. 41 tools across three phases: 26 processed in the
browser, 10 on the server, 5 on the AI tier, plus a programmatic interface and
organization accounts.

The specification is [docs/SRS.md](docs/SRS.md). It is normative. Requirement
identifiers below (FR-, CON-, DC-, SEC-, LIC-) refer to it, and every architectural rule
on this page traces to one. Read the SRS before changing anything structural; read this
page before writing any code.

The SRS states what the system shall do. This page states how this repository is
arranged so that it can. Where the two appear to conflict, the SRS wins and this page is
wrong.

---

## The six architectural invariants

These hold across every phase and every session. Each one is load-bearing for either
the product's differentiator, its cost structure, or its legal position. Changing one is
an amendment to the specification, not a refactor.

Restate the relevant ones in any brief you hand to someone — a session that has not been
told a rule will break it.

| # | Invariant | Enforced by |
| --- | --- | --- |
| INV-1 | `packages/tools-client` modules import nothing from UI, app or server packages. A tool is `(buffers, options) => buffers` and nothing else | Lint rule on import boundaries, dependency-cruiser reachability, CI |
| INV-2 | `packages/engines` is the only place that imports an engine library or shells out to a binary | Lint rule, dependency-cruiser, CI |
| INV-3 | Only the job service touches the queue or the database. API routes call services; services call engines | Lint rule, dependency-cruiser, code review |
| INV-4 | All configuration comes from environment variables through one typed config module. No hardcoded hosts, limits, keys or model names | Grep check in CI |
| INV-5 | Routes, navigation, sitemap and metadata are generated from the tool registry. Adding a tool touches no routing code | Test that fails on registry/route mismatch |
| INV-6 | No file content reaches disk, logs, analytics or any third party. Text leaves the browser only for the AI tier, and only as text | Code review, SEC-11 and FR-720 tests |

### INV-1 — A tool is `(buffers, options) => buffers`

A tool module takes buffers and options and returns buffers. It does not render, it does
not fetch, it does not know what a route is, and it does not import from `packages/ui`,
`apps/*` or anything server-side. The only internal package it may import is
`packages/core`, for the contract and the error taxonomy.

This is what makes a tool testable without a browser and movable between the worker, the
server equivalent required by FR-601, and the programmatic interface, without being
rewritten each time.

The import half is two rules, because they catch different mistakes. The ESLint boundary
rules see the specifier a file writes; the `inv-1-*` rules in
[.dependency-cruiser.cjs](.dependency-cruiser.cjs) build the graph first and see what a tool
can *reach*, which is what the invariant actually promises — a tool importing a module that
imports `packages/ui` names nothing forbidden and is still wrong. The signature half is the
contract in `packages/core`: if a tool needs something other than buffers and options, the
contract is wrong — fix the contract, not the tool.

**The one documented widening.** A tool may also import `packages/archive`, whose own
allowance is `packages/core` alone. It exists because Split PDF and result delivery both
have to pack a ZIP and are forbidden from importing each other, so the boundary pointed at
a third place rather than at either of theirs (D-10). The closure of what a tool can reach
is therefore still the contract plus a compression library — nothing that renders, nothing
that is an app, nothing server-side — and three things hold it there: the
`packages/archive` row in [scripts/boundaries.mjs](scripts/boundaries.mjs), the
`inv-1-archive-stays-a-leaf` cruiser rule, and an assertion in `describeToolInvariants`
that `packages/archive` has acquired no imports of its own. Widening it again is an
amendment, argued for in `packages/tools-client/src/testing/invariants.ts` where the
allowance is written down.

> FR-100, MNT-01, MNT-02, DC-06, PR-12

### INV-2 — Engines are reached only through `packages/engines`

`packages/engines` is the only place that imports an engine library or shells out to a
binary. Calling code names a capability — convert, recognise, render — and never a
component. Swapping LibreOffice for something else, or dropping an engine whose licence
position changed, touches one adapter.

This is the hedge against the open licensing decision (SRS OI-01), and it only works if
it is maintained before it is needed. An abstraction added after an engine must be
removed is an abstraction added too late.

It is also a security boundary. Conversion jobs run in an isolated process with no
network egress and reduced privileges, because PDF parsers and conversion engines
process untrusted input and have a documented history of memory-safety vulnerabilities
permitting remote code execution. That isolation is only enforceable if every spawn goes
through one place.

The lint rule bans process-spawning modules and a list of known engine libraries
everywhere but `packages/engines`. The list is a tripwire, not the boundary — a library
missing from it is caught in review and then added.

The browser tier has the same boundary in its own place. The structure engine Protect and
Unlock need for AES-256 runs in the worker, not on a server, so it cannot live in
`packages/engines`; it lives in `packages/tools-client/src/engines/`, and tools call the
capability there without naming the engine. The `inv-2-client-engine-boundary` cruiser rule
forbids loading it from anywhere else but that folder's test harness.

> CON-03, DC-10, MNT-03, LIC-04, FR-227, SEC-02

### INV-3 — Routes call services; services call engines

Only the job service touches the queue or the database. An HTTP handler validates,
authorizes and delegates. It does not open a connection, enqueue a job, or call an
engine directly.

Encoded against this layout in `apps/api`:

```
src/routes/     HTTP handlers. No queue, no database, no engine.
src/services/   Business operations. The queue and database live here. Services call engines.
```

The lint rule enforces the outer edges: routes cannot import an engine or a data client,
and nothing outside `src/services` can import a data client. The narrower reading — that
specifically the *job* service owns the queue, rather than any service — is code review,
as the invariant says.

> FR-222, FR-227, DC-07

### INV-4 — One typed config module, no hardcoded values

`packages/config` reads the environment, validates it, and exports a single typed config
object. No other package reads `process.env` or `import.meta.env`.

No hardcoded hosts, limits, keys or model names anywhere. Rate limits, quotas, model
selection and retention periods are runtime-configurable, because DC-09 requires them to
change without a redeployment and FR-309 requires model selection per operation.

Two halves, two checks. The lint rule stops anything but `packages/config` reading the
environment. [scripts/check-config.mjs](scripts/check-config.mjs) is the grep check: it
scans `apps/**` and `packages/**` for hosts, connection strings, addresses, model names
and credential literals, and fails the build on them. It runs inside `make lint`, and
therefore inside `make verify` and CI.

It is a grep, so it is a heuristic — it will not catch a limit written as a bare
integer. Where a literal is genuinely correct, annotate the line with a reason:

```ts
const PDF_HEADER = '%PDF-'; // config-exempt: format constant, ISO 32000-1
```

The reason is required. An exemption nobody can evaluate is indistinguishable from one
nobody thought about.

Every variable the system reads is listed in [.env.example](.env.example) with a comment
saying what it does. A variable that is not in that file does not exist.

> DC-09, FR-228, FR-309, FR-657

### INV-5 — Routes, navigation, sitemap and metadata come from the registry

The tool registry in `packages/core` is the single source of truth for which tools
exist. Routes, navigation, the tools index, the sitemap, `robots.txt`, and per-route
title, meta description, canonical URL and structured data are all generated from it.
Adding a tool means adding a registry entry and a tool module. It touches no routing code.

An entry carries structural facts only — slug, route, category, tier, accepted formats,
input bounds, output shape, structured-data type — and no prose. The display name,
description, search-result title and meta description are catalogue entries derived from
the slug by `toolStringId`, because UI-11 requires Urdu to be addable without a code
change and a sentence on a registry entry is a second place text lives, invisible to the
catalogue's completeness type. `category` exists for the set rather than for the tool, is
what the index groups by, and is never a path segment: DC-02 keeps routes flat.

The bounds are the route's, not the tool's, and the two are allowed to differ: merge's route
asks for two documents (FR-101) while `mergePdf` accepts one, because one document merges to
a copy of itself and a programmatic caller may ask for that (FR-601). `maximumDocuments` is
`number | 'unbounded'` rather than an optional number, so that "no ceiling" is something an
entry says rather than something it forgot — the default would otherwise be the dangerous
answer for every single-document tool. Intake enforces it before reading a byte; a bound that
only the tool checked is a bound the user meets after the upload rather than at the drop.

Both kinds of limit reach a tool the same way, as options the mount assembles: the input
bound from the registry entry, the output bound from `packages/config` (D-17). A limit that
reaches only the interface is a greyed-out button and nothing else.

Enforced by tests that fail on a mismatch in every direction there is one: a registry
entry with no route, a route with no registry entry, a client-tier entry with no island
mount, a client-tier entry whose tool module the package does not export, and two entries
sharing a slug. The duplicate check is a function exercised against a registry that *is*
broken — asserting that today's entries are distinct asserts nothing about the code.

The claim itself is also asserted, not inferred: `routes.test.ts` scans the shared route
sources for any tool identifier, so a template that branches on which tool it is rendering
fails. That assertion would not have passed before the island mounting moved out of
`[tool].astro` (D-15).

Each generated route is still a static document, complete before any JavaScript runs,
carrying the substantive explanatory content the advertising network requires. WASM
modules load on user interaction, not on page load.

> FR-500, FR-501, FR-502, FR-503, DC-01, DC-02, PR-01, PR-03, CON-05

### INV-6 — No file content leaves the device, and none of it is kept

No file content reaches disk, logs, analytics or any third party. Text leaves the browser
only for the AI tier, and only as text — extracted client-side, with the source file
never transmitted.

For the server tier, which does receive files: nothing is written to persistent storage,
uploads and outputs are deleted immediately after successful download and no later than
30 minutes after job completion, and a sweep enforces that independently of job
completion so failed and abandoned jobs are cleared too. No file name, file content or
document metadata appears in a log, an error report or an analytics event.

Redaction removes content; it does not cover it. An opaque rectangle over text leaves
that text recoverable by copy-paste or text extraction. FR-122 is safety-critical —
users redact identity documents and contracts with this tool, and acceptance requires
confirming the redacted content is absent from the output text layer.

Review and tests, not a lint rule: this one cannot be caught by looking at imports.

> CON-08, DC-08, FR-122, FR-225, FR-226, FR-301, SEC-11, FR-720, DP-01
## Workspace layout

A pnpm workspace. `apps/*` are deployables; `packages/*` are libraries.

| Path | Owns |
| --- | --- |
| `apps/web` | The public site; one statically pre-rendered route per tool. `src/islands/mounts/` is one `.astro` file per client tool, found by slug, which is the part of a route the registry cannot generate (D-15) |
| `apps/api` | The server tier: HTTP surface, job lifecycle, isolated workers, accounts, programmatic interface. `src/intake/` inspects uploads by content; `src/main/` holds the entry points, the only code that reads `@misterpdf/config/api`. Routes reach the job service through a port they declare (`routes/jobs-port.ts`), so their import graph never reaches an engine. `src/services/analytics/` is the analytics store, its rollup and 14-month purge, and the FR-712/FR-714 ledger; `src/main/analytics.ts` is the operator's import and report command |
| `packages/core` | Tool contract, tool registry, error taxonomy, page ranges, output-name derivation, the analytics events and their ingestion decoder (FR-720 as a type, via `Safe<E>` at `report`), shared types. The registry is what routes and metadata are generated from (INV-5) |
| `packages/tools-client` | Client tool modules that run in the browser, off the main thread. `src/pdf-lib/` is the shared engine module every pdf-lib tool uses; `src/engines/` is the browser tier's engine boundary, the only place the qpdf-wasm structure engine is loaded, reached by capability (`encryptDocument`, `decryptDocument`); `src/testing/` is the shared harness and the proofs generated for every tool: INV-1, INV-6, and that the tool writes no engine stamp into the user's document |
| `packages/archive` | The one ZIP packer, reachable from both the tool tier and the interface tier (D-10) |
| `packages/engines` | Server engine adapters; the only place an engine library is imported or a binary is spawned (INV-2). Includes the job sandbox (`sandbox/container.ts`): every server job, and every engine program an adapter starts, runs in its own container with no network, through the `Launcher` the adapter is given (FR-227). The image is `docker/engines/Dockerfile`, and Docling's is `docker/layout/Dockerfile` |
| `packages/ui` | The interface half of the kernel: intake, the run lifecycle (`runTool`, `useToolRun`), progress, result delivery, error presentation, and the analytics collector with its consent gate (`src/analytics/`) |
| `packages/config` | The one typed, validated config object (INV-4) |
| `scripts` | Build and check scripts: the licence gate and the INV-4 config gate |

### Dependency direction

Enforced by `eslint-plugin-import` boundary rules in
[eslint.config.mjs](eslint.config.mjs), which fail CI. Not by convention, and not by this
table — the table documents what the rules already enforce.

```
apps/web  ──▶ core, config, tools-client, ui
apps/api  ──▶ core, config, engines

tools-client ──▶ core, archive
ui           ──▶ core, archive
engines      ──▶ core
archive      ──▶ core

core    ──▶ (nothing internal)
config  ──▶ (nothing internal)
```

The machine-readable version is [scripts/boundaries.mjs](scripts/boundaries.mjs), which the
lint config and `scripts/boundaries.test.ts` both read. The table above documents it; that
file is it.

`packages/core` and `packages/config` are leaves. They import no other internal package,
which is what lets every other package depend on them without a cycle. No package
imports from `apps/*`.

The `tools-client` row is INV-1: core only, so a tool module cannot acquire a dependency
on the UI, an app, or anything server-side.

Three rules enforce the table, because they catch three different mistakes.
`import/no-restricted-paths` catches a relative path that climbs out of a package;
`no-restricted-imports` catches a `@misterpdf/*` specifier a package is not allowed to use;
and the graph rules in [.dependency-cruiser.cjs](.dependency-cruiser.cjs) catch a package
*reached* through a chain of otherwise-permitted imports, which neither per-file rule can
see. All three derive from `scripts/boundaries.mjs`, and `scripts/boundaries.test.ts`
asserts that the cruiser forbids every pair that file forbids and none that it permits —
because two statements of one table is two chances to disagree, and the more permissive one
would quietly become the real rule.

**None of the three sees a `.astro` file.** dependency-cruiser parses JavaScript and
TypeScript, and the lint rules' `files` globs are `.ts`/`.tsx`, so the route templates in
`apps/web/src/pages` and the island mounts in `apps/web/src/islands/mounts` are outside all
of it. `astro check` type-checks their frontmatter and the registry/route test covers what
they generate, but a template importing something it should not would compile and pass.

D-15 expected to shrink that gap by moving the island mounting into a `.ts` registry the
rules can see. It grew instead, by one file per client tool, and the reason is a constraint
rather than a preference: Astro resolves a `client:*` directive from the imports of the
template carrying it, so a component arriving from a TypeScript lookup table fails the build
with `NoMatchingImport`. The table was written first; the build refused it. What does
resolve dynamically is an Astro component, so each tool owns one `.astro` file under
`islands/mounts`, named for its slug, holding its own directive beside its own import.

What holds the line there is `routes.test.ts`, which asserts the correspondence in both
directions and checks each mount names its own island, takes configuration as props rather
than importing the config module, and is given an output bound exactly when its registry
entry says it produces many documents. Weaker than a graph rule, and the trade is explicit:
a per-tool file nothing lints, in exchange for shared route code no tool appears in.

The same `no-restricted-imports` rule carries INV-2 and INV-3: process-spawning modules
and known engine libraries are banned outside `packages/engines`, and queue and database
clients are banned outside `apps/api/src/services`. ESLint replaces rule options rather
than merging them, so each override restates the whole pattern set — the helper at the
top of the config exists for that reason. If you add an override that sets
`no-restricted-imports`, splice those patterns in, or you will silently switch the
invariants off for the files it names.

### Errors and user-facing text

Every failure anywhere — client or server, tool or engine or route — resolves to one of
the fixed kinds in `packages/core/src/errors`. A tool does not define an error type, and
does not write an error message. It picks a kind.

One error shape, three renderings, and no fourth place a failure gets described:

| Rendering | For | Requirement |
| --- | --- | --- |
| `renderUserMessage` | the person using it: cause and corrective action, plain language, no codes | UI-10 |
| `toApiCode` | an API consumer, matching on a stable code | CI-08 |
| `toAnalyticsClass` | the failure taxonomy that drives prioritisation | FR-703 |

**A published API code never changes.** A consumer has written `if (code === 'file_too_large')`
against it; renaming it does not break their build, it silently stops matching. Changing one
is a new major version of the interface (CI-06, FR-607), not an edit. `codes.test.ts` pins
every value literally and is meant to fail on a rename — it is not a change-detector to
regenerate.

**No error payload may contain file content, a file name or document metadata** (SEC-11,
FR-720), and this is a type error rather than a review comment. Two things make it so:
every error detail is built from numbers, booleans and enumerated literals, with no
free-form `string` and no `unknown` field; and `createError` runs its argument through
`Safe<D>`, which resolves to `never` if anything forbidden appears at any depth. The second
is what catches a pre-built variable carrying an extra `buffer` property — TypeScript's
excess property check only fires on object literals.

`ToolError` is deliberately not an `Error`. `Error` carries a free-form `message` and a
`stack`, and free-form strings are where file names end up. Where something must be thrown,
`ToolErrorException` sets `message` to the stable code and nothing else.

**All user-facing text lives in `packages/core/src/strings`,** keyed by identifier, with
an English catalogue. Nothing else contains a sentence: a component takes a `StringId`.
UI-11 requires that Urdu can be added without a code change, which only holds if the
catalogue is the one place text lives — `StringCatalogue` is `Record<StringId, string>`, so
a translation missing a key does not compile. The lint rule that catches inline prose is a
tripwire, not the boundary: it will not flag a two-word button label, so noticing one is
still review's job.

**A key is shared only if the sentence does not name the operation.** Two template-literal
unions over `RegisteredToolId` carry the rest, both built from a suffix list in
`packages/core/src/registry/content.ts`: `tool.<id>.*` is the route's own content, and
`tool.<id>.ui.*` is the handful of places a *shared* component renders a sentence about what
this tool is doing — the heading over the selection, two of the three progress stages, and
the result screen's heading and summaries. The components take those as `StringId` props and
`packages/ui` derives them from one `toolId`, so a new tool produces missing-key compile
errors in `en.ts` rather than rendering merge's words on its route (D-16). The test is
whether the sentence names what the tool does to the document: "Move up" does not, "Files to
merge" does. A tool whose options have no counterpart elsewhere — split's three ways to
divide a document — keys them under `tool.<id>.ui.*` too, but as its own vocabulary rather
than as a slot every tool must fill.

### The tool contract

A tool is `(buffers, options) => buffers`, and `packages/core/src/tool` is where that is
written down. `ToolInput` carries input documents, `ToolOutput` carries output documents
and suggested names, and `ToolContext` carries a progress callback and an abort signal —
nothing else, ever. A tool with a logger can log a file name; a tool with a `fetch` can
upload one.

**Declare a tool with `defineTool`.** It is the sanctioned constructor, in the same shape
and for the same reason as `createError`: the guard has to sit at a call site to see the
type argument that was actually used. `PlainOptions<TOptions>` resolves to `never` if the
options carry a function, a symbol, a `Date`, an `unknown` or any object with methods, and
the call stops compiling.

Options are plain data because three requirements converge on it, not for tidiness. They
cross a `postMessage` boundary (DC-06), so they must survive structured clone. They must
serialise to a request body for the server-side equivalent (FR-601). And forbidding
functions is what makes "progress is reported through `ctx.onProgress` and nowhere else"
mechanical rather than aspirational — a tool cannot be handed a second channel. Note the
contrast with error details, which forbid a wide `string`: a tool's options *must* allow
one, because a password and watermark text are the user's own typing and not something
read out of their document.

**Client tools run through the bridge, never directly.** `runToolInWorker` on the main
thread, `serveToolModule` inside the worker. PR-12 allows no main-thread block over 50ms,
and the bridge's whole main-thread cost is constant: documents are *transferred*, not
cloned, so handing over 50MB costs what handing over 50 bytes costs. Dropping the transfer
list is the easy way to lose PR-12 on the device the budgets are measured on, so
`bridge.test.ts` asserts it.

The bridge never throws and never rejects. It resolves to `completed`, `aborted` or
`failed`, and `failed` always carries a kind from the taxonomy — including for a worker
that crashed, never came up, or was killed for memory. Cancellation is a fourth thing and
not a failure, which is why the taxonomy has no `Cancelled` kind.

Its three deadlines are required parameters with no defaults. A default would be a
hardcoded limit, DC-09 requires limits to change without a redeployment, and
`packages/core` is a leaf that cannot read configuration — so the numbers come from
`packages/config` by way of `apps/web`. They are in `.env.example` already.

What the types cannot do, two lint rules do, both scoped to `packages/tools-client`:
`no-restricted-globals` stops a tool body reaching for `document`, `fetch`,
`localStorage`, `self` or `postMessage`, and a `no-restricted-syntax` selector permits
only `throw new ToolErrorException(...)`. Both are tripwires. Neither binds a WASM module
or a dependency, which is why the worker side closes the taxonomy at runtime as well: a
`RangeError` becomes `OutOfMemory` so REL-03 gets its explanatory message, and anything
unclassified becomes `Internal` so no user ever meets an unrendered failure.

> FR-100, PR-12, DC-06, MNT-01, MNT-02, UI-04, REL-03, HW-02, FR-601

### TypeScript

Strict mode everywhere, from a single root project. There is no per-package `tsconfig.json`,
so strictness cannot drift package by package. On top of `strict`:
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`noImplicitReturns`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`.

`lib` is `ES2022`, `DOM` and `DOM.Iterable`, and `jsxImportSource` is `preact`. The DOM
library is on for the whole tree because `lib` is one setting and `apps/web` and
`packages/ui` need it. `packages/tools-client` inherits it, so a tool module can now name
a DOM type where before it could not spell one — which is exactly the case the
`no-restricted-globals` rule scoped to that package was written for. If that rule is ever
narrowed, this is what it was holding up.

`any` is banned by lint rule. So is `@ts-ignore`. `@ts-expect-error` is permitted only
with a description explaining why.

Indexed access returns `T | undefined`. Handle it; do not assert it away.

Toolchain versions are pinned to the combination the plugins actually support: ESLint 9
with `eslint-plugin-import`, and TypeScript 5.9 with `typescript-eslint` 8. Raising
either past its supported peer range breaks the boundary rules, which is a worse outcome
than being a version behind.

---

## Stack

Settled in P5, after the OI-03 spike. Recorded here because it is a decision, not a
preference: a session that has to re-derive it will re-derive it differently.

| Layer | Choice | Why |
| --- | --- | --- |
| Site framework | **Astro** | Ships zero JavaScript by default, which is PR-03 and DC-01 rather than an optimisation. `getStaticPaths` reads the tool registry directly, so INV-5 needs no custom codegen |
| Interactive islands | **Preact** | ~3KB against React's ~45KB. Nothing in `packages/ui` needs React's ecosystem, and 42KB is a quarter of the PR-03 budget |
| PDF structure and page operations | **pdf-lib** (MIT) | The default for the FR-100 series, as SRS Appendix C already names it |
| Encryption, AES-256, linearisation | **qpdf-wasm** (Apache-2.0) | Loaded lazily, on the routes that need it. pdf-lib cannot do AES-256, which FR-116 and FR-117 require |
| Server job store | **SQLite**, Node's built-in binding | Job records, quota counters and operator settings for every process on a host, with no new dependency. Never file content (DC-08). Multi-host deployment needs a networked store behind the same `JobStore` shape |
| Job isolation | **Docker** (Apache-2.0) | One container per job: `--network none`, non-root, read-only, cgroup limits. No unisolated fallback exists |
| Layout and table recognition | **Docling** (MIT), in its own image (`docker/layout`) | A PDF does not record its tables or paragraphs, so FR-203 and FR-201 need a layout model. LibreOffice cannot export a PDF to a spreadsheet at all, and its PDF import makes Word documents of text boxes (OI-04). PDF to Word is Docling's HTML imported by LibreOffice. Two cores and a page limit, so a job fits 120 s |

### Why Astro does not compromise INV-1

The framework reaches the route shells and `packages/ui`, and stops there. A tool module
is `(buffers, options) => buffers` and imports only `packages/core`, so it has no Astro in
it, no Preact in it, and nothing to port if the shell is ever replaced. That insurance is
already paid for by the contract; the framework choice does not buy it again, and must not
be allowed to spend it.

### Engine choice is per tool, not global

`packages/engines` and the tool contract exist so that two tools can use two engines
without either knowing about the other. pdf-lib is the default because most of FR-100 is
page-tree work, not because it is the house engine. A tool that needs something pdf-lib
cannot do names the capability and gets qpdf, and that is the boundary working rather than
an inconsistency to tidy up.

**Weight is decided per route, and merge is the cheapest route there is.** FR-101 is the
most likely first touch in the product, so its first-load cost matters more than anywhere
else: 172KB of qpdf on a 3G connection is a second or two of blank screen on the device
the budgets are measured on. A route that does not need an engine does not ship one.

### What the measurements say

From [docs/OI-03-findings.md](docs/OI-03-findings.md), merging 10 files / 50MB / 500
pages, same corpus and same worker in both arms:

| Engine | Focused | Backgrounded | Transfer, brotli |
| --- | --- | --- | --- |
| pdf-lib | **383 ms** | 4,922 ms | 166KB |
| qpdf-wasm | 813 ms | 4,360 ms | 355KB |

pdf-lib is faster in the foreground and lighter over the wire. Backgrounding costs both
engines most of the PR-06 budget — 5.4× for qpdf, 12.9× for pdf-lib — and the answer to
that is chunking the work, not 172KB on every first visit.

Two things that table does not settle. **OI-03 is still open**: every figure above was
taken on an Apple Silicon laptop over localhost, and a desktop result can prove a
requirement fails but cannot prove one passes. And **HW-02 is unestablished for pdf-lib
specifically** — the 111MB live-heap figure is qpdf's, measured through
`measureUserAgentSpecificMemory()`; the pdf-lib arm had no WASM heap to read and fell back
to `usedJSHeapSize`, which OI-03's own first finding shows overstates by roughly threefold.
pdf-lib holds the document graph as JavaScript objects instead of streaming through MEMFS,
so its memory profile is structurally different and has to be measured, not inferred. Both
belong to the phone run OI-03 already owes.

> PR-01, PR-03, PR-06, DC-01, DC-02, FR-500, FR-501, FR-101, FR-116, FR-117, CON-03, OI-03

---

## Licence rules

The product is a publicly accessible service. Incorporating a network-copyleft component
into one can oblige the operator to publish its own source, or to buy a commercial
licence from the rights holder. This is the constraint that shapes engine selection.

**No component under AGPL, GPL, SSPL or any other network-copyleft licence may be
incorporated unless a commercial licence has been obtained and recorded.** This includes
transitive dependencies, which is where it will actually happen.

**An unknown licence fails the build.** A dependency whose licence cannot be read is a
dependency whose obligations cannot be honoured. Unknown is treated as forbidden, not as
a warning.

This is verified automatically, not reviewed by hand:

```
make licence
```

[scripts/check-licences.mjs](scripts/check-licences.mjs) walks the entire installed
dependency tree — the pnpm store, nested `node_modules`, every workspace — collects one
entry per distinct `name@version`, and exits non-zero on anything forbidden or
unrecognised. It runs inside `make verify` and therefore on every push and pull request.

Dual licences (`MIT OR GPL-3.0`) pass on the permissive branch, since the licensor
offers a choice. Conjunctions (`MIT AND GPL-3.0`) fail, since every term binds.

If a commercial licence has genuinely been obtained, record it in
[scripts/licence-exceptions.json](scripts/licence-exceptions.json) with the reason and
the approval. That file is the register LIC-01 requires and is reviewed before each
release. An entry there asserts that paperwork exists. Do not add one to quiet the build.

Two engines are currently excluded on this basis: **Ghostscript** and **MuPDF**, both
AGPL-3.0. Both would simplify compression (FR-115) and archival conversion (FR-209).
Neither is usable until SRS OI-01 is closed. INV-2 exists so that closing it the other
way is an adapter change rather than a rewrite.

This repository records an engineering position, not legal advice.

> CON-03, DC-05, LIC-01 to LIC-05

---

## Commands

Everything goes through `make`. The Makefile calls pnpm directly if it is on `PATH`, and
through `corepack` otherwise.

| Command | Does |
| --- | --- |
| `make install` | Install workspace dependencies from the lockfile |
| `make dev` | Run every workspace that defines a dev script |
| `make build` | Build every workspace that defines a build script |
| `make test` | Run the test suites |
| `make lint` | ESLint (INV-1 to INV-4, UI-11), the dependency-cruiser graph rules (INV-1 to INV-3) and the INV-4 config gate |
| `make typecheck` | Type-check the whole tree under strict mode |
| `make licence` | Fail on AGPL, GPL, SSPL or unknown licences anywhere in the tree |
| `make verify` | **The gate**: typecheck, lint, build, test, licence, in that order |
| `make licence-register` | Write the third-party component register to `LICENCES.md` |
| `make clean` | Remove build output, caches and installed dependencies |

`make verify` is exactly what CI runs on every push and pull request. There is no second,
stricter pipeline. If it passes locally it passes in CI.

`build` is in the gate for one test. [apps/web/src/bundle.test.ts](apps/web/src/bundle.test.ts)
reads `dist` to assert that qpdf is fetched when a run starts rather than shipped in a page
bundle (FR-501, FR-116, FR-117). No arrangement of source can answer that — a bundler may hoist
a dynamic import into the chunk that reaches it, and every source-level assertion would still
pass — and the test deliberately does not build for itself, because spawning a process outside
`packages/engines` is INV-2 and a test is not an exception to an invariant. The build is about a
second.

---

## Definition of done

A change is done when all of the following are true. Not most of them.

1. **`make verify` passes.** Typecheck, lint, build, test and licence, from a clean install.
2. **No invariant is weakened.** If the change touches one of INV-1 to INV-6, the pull
   request says which, and why that is the right call.
3. **The requirement is named.** Every change traces to an SRS identifier. A change that
   traces to none is either out of scope or an SRS amendment — say which.
4. **Tests cover the failure, not just the success.** Oversized input, wrong file type,
   corrupt document, exhausted memory, cancelled job, timeout. The success path is the
   easy half.
5. **The registry/route test passes, and exists.** INV-5 is enforced by a test that
   fails on a registry/route mismatch in both directions — a registry entry with no
   route, a route with no registry entry. The change that first introduces routes or the
   registry owes that test; it is not deferrable to the change after.
6. **Client tools are proven not to upload, and not to sign.** For anything under FR-100: a
   test asserting no network request carries file content, that the module imports nothing
   outside `packages/core` (INV-1), and that the output carries no metadata the input did
   not — FR-800 to FR-802, which apply to every tool in every tier. All three are generated
   by `describeToolInvariants`; a tool exempt from one says so at the call site. The
   evidence is read from the object graph and never from the serialized bytes: metadata
   lives inside compressed object streams, so a textual search reports absence either way
   and proves nothing. pdf-lib stamps itself onto any document it opens or creates unless
   told not to, which twelve tools did until FR-121 made it impossible to ignore.
7. **Server jobs are proven to be cleaned up.** For anything under FR-200: a test that
   the retention sweep clears a failed and an abandoned job, not only a completed one.
8. **INV-6 is covered by test, not assertion.** The SEC-11 and FR-720 tests: no file
   name, file content or document metadata in a log, an error report or an analytics
   event. For the AI tier, that what crosses the boundary is extracted text and never the
   source file (FR-301).
9. **Errors state cause and correction in plain language.** No technical codes in the
   user interface. Machine-readable codes belong in the programmatic interface, where
   they are mandatory and stable.
10. **New dependencies pass the licence gate** and are justified in the pull request. A
   dependency that only passes by way of an exceptions entry needs the paperwork, not the
   entry.
11. **Performance budgets hold.** Measured on a mid-range Android device over a simulated
   3G connection, which is the dominant user profile — not on the machine the code was
   written on.
12. **Strings are externalized** and the interface works from 360px upward.

### Not done

Hand-written routing for a new tool, instead of a registry entry (INV-5). A tool route
without the explanatory content the advertising network requires. A tool module that
imports anything but `packages/core` (INV-1). Spawning a binary or importing an engine
library outside `packages/engines` (INV-2). A route that opens a database connection or
calls an engine directly (INV-3). Reading `process.env` outside `packages/config`, or a
hardcoded host, limit, key or model name anywhere (INV-4). A new error type, or an error
message written at the call site instead of a kind and a catalogue entry. Changing a
published API error code. Overlay-only redaction.
Logging a file name (INV-6). Widening a lint rule, adding a `config-exempt` without a
real reason, or adding a licence exception without the paperwork.

Any of these fails review regardless of whether the feature works.
