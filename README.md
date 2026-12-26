# MisterPDF

**Free online PDF tools that run in your browser.** Merge, split, compress,
convert, OCR, sign and edit PDF files — without uploading them anywhere.

[misterpdf.com](https://misterpdf.com)

## Why MisterPDF

Most online PDF tools upload your documents to a server. MisterPDF does the
work inside your browser using WebAssembly, so your files never leave your
device. No account, no upload, no tracking.

## Tools

**Organise** — merge, split, remove pages, extract pages, reorder, rotate, crop
**Convert** — PDF to Word, Excel, PowerPoint, JPG, PNG, text, Markdown; and back
**Optimise** — compress, OCR, repair
**Secure** — password protect, unlock, sign, redact, flatten
**Edit** — watermark, page numbers, headers and footers, forms, metadata

26 of the 41 tools run client-side via WebAssembly; 10 format conversions run
server-side because in-browser office conversion is not yet viable on a mid-range
phone. 5 are AI-assisted. Which tool runs where is stated per tool, because the
privacy claim is true for 26 of them and false for 10.

---

## Getting started

Requires Node 22 or later. pnpm comes from `corepack`, which ships with Node, so there is
nothing to install globally.

```sh
make install
make verify
```

`make verify` runs typecheck, lint, test and the licence gate in that order. It is what CI
runs on every push and pull request.

Copy [.env.example](.env.example) to `.env` for local development. Every variable the
system reads is listed there with a comment.

## Layout

| Path | Owns |
| --- | --- |
| `apps/web` | The public site; one statically pre-rendered route per tool |
| `apps/api` | The server tier: job lifecycle, isolated workers, accounts, programmatic interface |
| `packages/core` | Tool contract, tool registry, error taxonomy, shared types |
| `packages/tools-client` | Client tool modules that run in the browser, off the main thread |
| `packages/engines` | Server engine adapters behind a substitutable abstraction |
| `packages/ui` | Shared components: intake, progress, result delivery |
| `packages/config` | The one typed, validated configuration object |
| `scripts` | Build and check scripts, including the licence gate |

Run `make help` for the full list of targets.

## Before writing code

Read [CLAUDE.md](CLAUDE.md) for the six architectural invariants, the licence rules and
the definition of done, and [docs/SRS.md](docs/SRS.md) for the specification itself. The
SRS is normative; CLAUDE.md explains how this repository is arranged to satisfy it.

Six architectural invariants hold across the whole system; four of them are enforced by
`make verify` rather than by review. Dependency direction, engine isolation and the
route/service split are lint rules. Configuration is a lint rule plus a grep check. And
no component under AGPL, GPL or SSPL may be incorporated — including transitive
dependencies — which `make licence` checks on every build.
