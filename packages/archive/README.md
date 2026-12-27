# @misterpdf/archive

One ZIP packer, reachable from both the tool tier and the interface tier.

A leaf over `@misterpdf/core`, with `fflate` as its only other dependency. It exists
because INV-1 forbids `packages/tools-client` from importing `packages/ui`, and both of
them needed to pack a set of documents into one archive — Split PDF for its
`delivery: 'archive'` option (FR-102), result delivery for UI-05's "download all". The
boundary pointed at a third place rather than at either of theirs.

Entries are **stored, not deflated**: PDFs and images are already compressed, and
deflating them again spends a phone's CPU to make the archive marginally larger.

Entry names are **the names the tool suggested**, with an ordinal prefix applied only
where two documents in the same set collide. Ordering a folder of pieces is the tool's
job, in the names it produces, because those names are what every delivery path carries —
including `delivery: 'files'`, where there is no archive at all. The reasoning is in
[`src/zip.ts`](src/zip.ts) and it closes D-10 in `docs/duplication-report.md`.

> UI-05, FR-102, PR-03, INV-1, INV-2
