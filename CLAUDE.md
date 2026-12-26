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

These hold across every phase. They are not preferences, and they are not negotiable
inside a pull request — each one is load-bearing for either the product's differentiator,
its cost structure, or its legal position. Changing one is an amendment to the SRS, not a
refactor.

### INV-1 — Processing happens on the client unless it provably cannot

Any operation technically capable of browser execution executes in the browser, and no
file content leaves the device. Server execution is the exception, taken only where
browser execution has been evaluated and rejected on evidence — as it was for office
document conversion, recorded in SRS Appendix C.

Client-side processing runs in a Web Worker, never on the main thread: a WASM operation
on the main thread freezes the interface and triggers the browser's unresponsive-page
prompt on mobile.

This is the product's privacy claim and the reason 26 of 41 tools keep working when the
server is down. It is also why per-operation external cost on the free tiers is zero.

> FR-100, CON-01, CON-02, DC-06, PR-12, AVL-03

### INV-2 — A tool is an independent module behind one contract

Every tool is a self-contained module that satisfies the tool contract in
`packages/core` and announces itself through the registry there. Adding a tool adds a
module and a registry entry. It does not modify another tool, and it does not modify the
intake, progress or download components it composes.

If adding the 42nd tool requires editing any of the first 41, the contract is wrong —
fix the contract, not the tool.

> MNT-01, MNT-02

### INV-3 — Every tool route is pre-rendered and complete without script

A tool route is served as a static document: title, meta description, canonical URL,
structured data and the substantive explanatory content, all present before any
JavaScript runs. Search engines and the advertising network both see a complete page.

WebAssembly modules load on user interaction, not on page load. A visitor who reads the
page and leaves downloads no engine.

> FR-500, FR-501, FR-502, FR-503, DC-01, PR-01, PR-03, CON-05

### INV-4 — One typed configuration object, built once, validated once

`packages/config` reads the environment, validates it, and exports a single typed config
object. No other package reads `process.env` or `import.meta.env`. A lint rule fails the
build on any attempt.

Rate limits, quotas, model selection and retention periods are runtime-configurable,
because DC-09 requires them to change without a redeployment.

Every variable the system reads is listed in [.env.example](.env.example) with a comment
saying what it does. A variable that is not in that file does not exist.

> DC-09, FR-228, FR-309, FR-657

### INV-5 — Processing engines sit behind a substitutable abstraction

Conversion, OCR, PDF structure and HTML rendering are reached only through adapters in
`packages/engines`. Calling code names a capability, never a component. Swapping
LibreOffice for something else, or dropping an engine whose licence position changed,
touches one adapter.

This is the hedge against the open licensing decision (SRS OI-01). It only works if it
is maintained before it is needed — an abstraction added after an engine must be removed
is an abstraction added too late.

> DC-10, MNT-03, CON-03, LIC-04

### INV-6 — No file content is retained, logged or measured

File content is never written to persistent storage at any tier. Uploads and outputs are
deleted immediately after successful download and no later than 30 minutes after job
completion, enforced by a sweep that runs independently of job completion so that failed
and abandoned jobs are cleared too.

No file content, file name or document metadata appears in a log, an error report or an
analytics event. Server jobs run in an isolated process with no network egress and
reduced privileges, because PDF parsers and conversion engines process untrusted input
and have a documented history of memory-safety vulnerabilities.

Redaction removes content, it does not cover it. An opaque rectangle over text leaves
that text recoverable by copy-paste. FR-122 is safety-critical: users redact identity
documents with it.

> CON-08, DC-08, FR-122, FR-225, FR-226, FR-227, SEC-11, FR-720, DP-01

---

## Workspace layout

A pnpm workspace. `apps/*` are deployables; `packages/*` are libraries.

| Path | Owns |
| --- | --- |
| `apps/web` | The public site; one statically pre-rendered route per tool |
| `apps/api` | The server tier: HTTP surface, job lifecycle, isolated workers, accounts, programmatic interface |
| `packages/core` | Tool contract, tool registry, error taxonomy, shared types |
| `packages/tools-client` | Client tool modules that run in the browser, off the main thread |
| `packages/engines` | Server engine adapters behind the INV-5 abstraction |
| `packages/ui` | Shared components: intake, progress, result delivery, error presentation |
| `packages/config` | The one typed, validated config object (INV-4) |
| `scripts` | Build and check scripts, including the licence gate |

### Dependency direction

Enforced by `eslint-plugin-import` boundary rules in
[eslint.config.mjs](eslint.config.mjs), which fail CI. Not by convention, and not by this
table — the table documents what the rules already enforce.

```
apps/web  ──▶ core, config, tools-client, ui
apps/api  ──▶ core, config, engines

tools-client ──▶ core
ui           ──▶ core
engines      ──▶ core

core    ──▶ (nothing internal)
config  ──▶ (nothing internal)
```

`packages/core` and `packages/config` are leaves. They import no other internal package,
which is what lets every other package depend on them without a cycle. No package
imports from `apps/*`.

Two rules enforce this, because they catch different mistakes: `import/no-restricted-paths`
catches a relative path that climbs out of a package, and `no-restricted-imports` catches
a `@misterpdf/*` specifier a package is not allowed to use. The allowed-import table lives
at the top of the lint config; edit it there and the rules follow.

### TypeScript

Strict mode everywhere, from a single root project. There is no per-package `tsconfig.json`,
so strictness cannot drift package by package. On top of `strict`:
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`noImplicitReturns`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`.

`any` is banned by lint rule. So is `@ts-ignore`. `@ts-expect-error` is permitted only
with a description explaining why.

Indexed access returns `T | undefined`. Handle it; do not assert it away.

Toolchain versions are pinned to the combination the plugins actually support: ESLint 9
with `eslint-plugin-import`, and TypeScript 5.9 with `typescript-eslint` 8. Raising
either past its supported peer range breaks the boundary rules, which is a worse outcome
than being a version behind.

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
Neither is usable until SRS OI-01 is closed. INV-5 exists so that closing it the other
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
| `make lint` | Lint, including the dependency-direction and environment-access boundaries |
| `make typecheck` | Type-check the whole tree under strict mode |
| `make licence` | Fail on AGPL, GPL, SSPL or unknown licences anywhere in the tree |
| `make verify` | **The gate**: typecheck, lint, test, licence, in that order |
| `make licence-register` | Write the third-party component register to `LICENCES.md` |
| `make clean` | Remove build output, caches and installed dependencies |

`make verify` is exactly what CI runs on every push and pull request. There is no second,
stricter pipeline. If it passes locally it passes in CI.

---

## Definition of done

A change is done when all of the following are true. Not most of them.

1. **`make verify` passes.** Typecheck, lint, test and licence, from a clean install.
2. **No invariant is weakened.** If the change touches one of INV-1 to INV-6, the pull
   request says which, and why that is the right call.
3. **The requirement is named.** Every change traces to an SRS identifier. A change that
   traces to none is either out of scope or an SRS amendment — say which.
4. **Tests cover the failure, not just the success.** Oversized input, wrong file type,
   corrupt document, exhausted memory, cancelled job, timeout. The success path is the
   easy half.
5. **Client tools are proven not to upload.** For anything under FR-100: a test asserting
   no network request carries file content.
6. **Server jobs are proven to be cleaned up.** For anything under FR-200: a test that
   the retention sweep clears a failed and an abandoned job, not only a completed one.
7. **Errors state cause and correction in plain language.** No technical codes in the
   user interface. Machine-readable codes belong in the programmatic interface, where
   they are mandatory and stable.
8. **New dependencies pass the licence gate** and are justified in the pull request. A
   dependency that only passes by way of an exceptions entry needs the paperwork, not the
   entry.
9. **Performance budgets hold.** Measured on a mid-range Android device over a simulated
   3G connection, which is the dominant user profile — not on the machine the code was
   written on.
10. **Strings are externalized** and the interface works from 360px upward.

### Not done

Adding a tool route without the explanatory content INV-3 requires. Reading
`process.env` outside `packages/config`. Reaching an engine without going through its
adapter. Overlay-only redaction. Logging a file name. Silencing the licence gate. Any of
these fails review regardless of whether the feature works.
