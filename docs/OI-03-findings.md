# OI-03 — in-browser processing limits

## Interim findings

| Field | Value |
| --- | --- |
| Open issue | OI-03, validation of ASM-02 |
| Status | **Open.** Desktop lower bound only; the deciding measurement has not been taken |
| Date | 2026-12-26 |
| Owner | Engineering |
| Due | Before Phase 1 implementation |

ASM-02 assumes client devices have enough memory for in-browser processing of files up to
100MB, and SRS §2.6 says it should be tested with real files on a low-end Android device.
This records what a spike measured, what it corrected, and what is still missing.

**It does not close OI-03.** Everything below was measured on an Apple Silicon MacBook Air
over localhost, which is the opposite of the target device on two axes that matter: CPU
speed and available memory. A desktop result can prove a requirement *fails*; it cannot
prove one passes. The phone run is still owed.

---

## What was measured

qpdf 11 (Apache-2.0) compiled to WebAssembly, via `@jspawn/qpdf-wasm`, merging generated
PDFs in a Web Worker. Comparison arm: pdf-lib 1.17.1 (MIT, pure JavaScript). Neither is
network-copyleft, so CON-03 is satisfied by both.

The corpus is generated rather than collected: each file carries one image XObject per
page of incompressible bytes, so a 50MB input is 500 page objects and 500 streams rather
than one large one. Merge cost tracks object count at least as much as byte count, and a
single enormous stream would have flattered the result.

## Results

Device-independent, so these are settled:

| Payload | Uncompressed | Brotli over the wire |
| --- | --- | --- |
| `qpdf.wasm` | 1,274,647 B | 337,785 B |
| `qpdf.js` glue | 52,796 B | 16,878 B |
| **WASM arm total** | **1,327,443 B** | **354,663 B** |
| pdf-lib (pure JS, for comparison) | 523,417 B | 165,843 B |

Desktop lower bound, foreground tab, median of five runs where noted:

| Measurement | Value | Requirement |
| --- | --- | --- |
| Init, cold | 24 ms (9 ms fetch over localhost + 15 ms compile) | PR-04 < 3 s |
| Init, warm | 11 ms, `transferSize` 0 — cache hit confirmed | PR-05 < 500 ms |
| Merge 10 files / 50MB / 500 pages, tab focused | **813 ms** | PR-06 < 5 s |
| Merge, same work, tab backgrounded | **4,360 ms** | PR-06 < 5 s |
| Peak live heap, 50MB input, lean path | **111 MB** | HW-02 < 512 MB |
| Peak live heap, 50MB input, naive path | 216 MB | HW-02 < 512 MB |
| Peak used heap (live + uncollected garbage) | 339–372 MB | — |
| Largest input survived | ≥ 300 MB, ladder exhausted without a crash | — |
| pdf-lib, same merge | 4,922 ms backgrounded / 383 ms focused | PR-06 < 5 s |

The cold-init figure is not a measurement of PR-04. Nine of its milliseconds were a
localhost fetch; on the target it is 338KB over whatever connection the user has, which is
the whole of the requirement and is untested.

---

## Four findings that change the model

### 1. The memory figure has to be live, not used

`performance.memory.usedJSHeapSize` counts garbage that has not been collected yet. For
this workload it overstates memory roughly threefold: 372MB used against 111MB live for
the same 50MB merge. HW-02 should be read against live memory, because garbage is
reclaimable under pressure and a phone collects before it dies.

Measuring live memory requires `performance.measureUserAgentSpecificMemory()`, which needs
a secure context and `crossOriginIsolated`. A phone reached over `http://192.168.x.x` has
neither, and would report the threefold-high figure and fail HW-02 for the wrong reason.

### 2. Peak live memory halves for free

| Phase, 50MB input | Naive | Lean |
| --- | --- | --- |
| Input written to MEMFS | 102 MB | 102 MB |
| Input array released | 102 MB (held) | **52 MB** |
| qpdf finished | 156 MB | **106 MB** |
| Output taken | 206 MB (`readFile`) | **106 MB** (Blob) |
| **Peak live** | **216 MB** | **111 MB** |

Two changes. Release each input array once MEMFS holds the bytes, rather than keeping a
second copy of the user's document for the length of the operation. And take the output as
a `Blob` built off the MEMFS backing array instead of `FS.readFile` — Blob storage is not
JS heap, so the output phase adds nothing, and a Blob is what result delivery wants anyway
(FR-504).

Output was byte-identical both ways (52,428,626 B) and the timing was unchanged
(818–853 ms lean, against 798–827 ms naive). The saving costs nothing.

### 3. A backgrounded tab is 5.4× slower

The identical merge: **813 ms** focused, **4,360 ms** backgrounded. Five runs each, tightly
clustered within both regimes, no thermal throttling involved. The operating system moves a
background tab's worker onto efficiency cores and drops its scheduling priority.

This is a product risk, not only a measurement artifact. A user who switches away mid-merge
takes that penalty, and Android freezes background tabs more aggressively than macOS does.
Client-side processing under FR-100 is exposed to this in a way the server tier is not; it
may warrant a requirement of its own.

It is also a trap for anyone benchmarking this later. Timings taken without controlling for
focus are not comparable to each other.

### 4. The memory is MEMFS's, not WebAssembly's

qpdf's WASM linear memory never moved off 16MB for any input size up to 300MB — it streams
through filesystem syscalls rather than loading documents into linear memory. Every
megabyte that matters is on the JavaScript heap, in Emscripten's MEMFS.

MEMFS over-allocates only 1.055× on a completed file. The 250MB-odd transient is the
geometric series of buffers discarded while the output file grows incrementally at about
1.125× a time. The lean path does not touch it, because it belongs to qpdf's write pattern,
and it is collectable — but it is what a crash ladder actually runs into, and it scales with
output size. On a memory-constrained device this transient, not the live figure, is the
likely failure mode.

---

## What is still owed

A run on a low-end Android phone over a throttled connection. Specifically:

1. **PR-04**, which is untested: 338KB over a real connection, plus compile on a slow CPU.
2. **PR-06** on a slow CPU, in both focus regimes. The backgrounded desktop figure is
   already at 87% of the budget.
3. **HW-02** against live memory, which needs the page served over HTTPS to be a secure
   context.
4. **The crash ladder**, which is the direct empirical answer to ASM-02 and needs no memory
   API at all. The desktop exhausted the ladder at 300MB without crashing; a phone will not.

ASM-02 claims 100MB. HW-02 budgets for 50MB. These two do not agree, and OI-03 cannot be
closed without saying which is right — at 100MB the lean path projects to roughly 220MB
live, with a transient several times that.

## If the phone run fails

The requirements that move are HW-02 (budget, or the file-size cap), ASM-02 (the 100MB
claim), PR-06, and the scope of FR-100. A server fallback stops being HW-03's
nice-to-have and becomes mandatory, which pulls in CON-01 and CON-02.

## Reproducing

The spike is deliberately not in the repository: it is gitignored, and it is deleted rather
than integrated. It was a single page serving a worker, a generated corpus, and the two
engines above, with the page computing the pass/fail table itself so the device under test
yields the verdict directly.

> OI-03, ASM-02, PR-03, PR-04, PR-05, PR-06, PR-12, HW-02, HW-03, FR-100, FR-504, CON-03
