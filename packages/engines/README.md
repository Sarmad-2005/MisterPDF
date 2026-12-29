# @misterpdf/engines

Owns the server-side engine adapters — conversion, OCR, PDF structure, HTML rendering — and is the only package that may import an engine library or shell out to a binary (INV-2, DC-10, MNT-03).

| Capability interface | Real adapter | Program | Licence | Versions |
| --- | --- | --- | --- | --- |
| `DocumentConverter` | `LibreOfficeConverter` | `soffice` | MPL-2.0 | 7.4 – 26.x |
| `PdfStructureTool` | `QpdfStructureTool` | `qpdf` | Apache-2.0 | 11.7 – 12.x |
| `OcrEngine` | `TesseractOcrEngine` | `tesseract` | Apache-2.0 | 5.x |
| `HtmlRenderer` | `ChromiumHtmlRenderer` | `chromium` | BSD-3-Clause | 120+ |

Each adapter's doc comment states the program, where it comes from, the versions it was written against and its known failure modes; `ENGINE_REGISTER` holds the same facts as data and `register.test.ts` checks them. Fakes for tests are at `@misterpdf/engines/fakes`.

- **Outcomes, not exceptions.** Every call resolves to `completed`, `aborted` or `failed` with a kind from the error taxonomy. Nothing a program prints reaches a caller.
- **One spawn site.** `src/process/run.ts` starts every program, with a required deadline, its own process group, no inherited environment and bounded diagnostics. `inv-2-one-spawn-site` in `.dependency-cruiser.cjs` enforces it.
- **Every program in a container of its own (FR-227, SEC-02).** An adapter starts its program through the `Launcher` it is constructed with, never through `run.ts`. On a server that is a `ContainerLauncher`: one container per start, from the engines image ([docker/engines/Dockerfile](../../docker/engines/Dockerfile)), with no network, not root, a read-only root, cgroup memory, CPU and process limits, and the job's workspace mounted at its own path as the only writable place. A container killed for memory is reported as `OutOfMemory`; one that could not be removed fails the call. `inv-2-adapters-start-through-a-launcher` keeps adapters off `run.ts`, and `inv-2-host-launcher-only-in-tests` keeps the unisolated `HOST_LAUNCHER` (exported only from `@misterpdf/engines/testing`) out of production code.
- **Every real-adapter suite runs twice**, on this machine and in a container (`testing/hosts.ts`), each skipped where its host is missing. CI builds the image and fails if any container-hosted test was skipped (`scripts/check-required-suites.mjs`).
- **Chromium runs without its own sandbox, and only inside a job container.** Its sandbox needs user namespaces, which Docker's default seccomp profile refuses without capabilities the container does not grant, so the container is the boundary. The adapter starts `CONTAINER_CHECK`, which confirms from inside — `/.dockerenv`, a read-only root, loopback as the only interface, not root — before executing the browser with `--no-sandbox`; anywhere else it refuses, and the render fails as `EngineFailure` with the refusal `unsandboxed-outside-container`. There is no host mode for Chromium.
- **Private, removed workspaces.** Every job works in a fresh private directory under the configured work root (`API_WORK_DIR`), removed however the job ends.
- **SEC-06.** The HTML renderer fetches only from allowlisted hosts with public addresses, enforced inside the browser's network stack, with names resolved and pinned by the adapter.

Not here: PDF to spreadsheet (FR-203; LibreOffice cannot open a PDF as a spreadsheet), rasterising PDF pages for OCR, and anything that would need Ghostscript or MuPDF (AGPL-3.0, excluded under LIC-03).
