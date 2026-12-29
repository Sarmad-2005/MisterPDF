# @misterpdf/engines

Owns the server-side engine adapters — conversion, OCR, PDF structure, HTML rendering — and is the only package that may import an engine library or shell out to a binary (INV-2, DC-10, MNT-03).

| Capability interface | Real adapter | Program | Licence | Versions |
| --- | --- | --- | --- | --- |
| `DocumentConverter` | `LibreOfficeConverter` | `soffice` | MPL-2.0 | 7.4 – 25.x |
| `PdfStructureTool` | `QpdfStructureTool` | `qpdf` | Apache-2.0 | 11.x – 12.x |
| `OcrEngine` | `TesseractOcrEngine` | `tesseract` | Apache-2.0 | 5.x |
| `HtmlRenderer` | `ChromiumHtmlRenderer` | `chromium` | BSD-3-Clause | 120+ |

Each adapter's doc comment states the program, where it comes from, the versions it was written against and its known failure modes; `ENGINE_REGISTER` holds the same facts as data and `register.test.ts` checks them. Fakes for tests are at `@misterpdf/engines/fakes`.

- **Outcomes, not exceptions.** Every call resolves to `completed`, `aborted` or `failed` with a kind from the error taxonomy. Nothing a program prints reaches a caller.
- **One spawn site.** `src/process/run.ts` starts every program, with a required deadline, its own process group, no inherited environment and bounded diagnostics. `inv-2-one-spawn-site` in `.dependency-cruiser.cjs` enforces it.
- **Private, removed workspaces.** Every job works in a fresh private directory under the configured work root (`API_WORK_DIR`), removed however the job ends.
- **SEC-06.** The HTML renderer fetches only from allowlisted hosts with public addresses, enforced inside the browser's network stack, with names resolved and pinned by the adapter.

Not here: PDF to spreadsheet (FR-203; LibreOffice cannot open a PDF as a spreadsheet), rasterising PDF pages for OCR, and anything that would need Ghostscript or MuPDF (AGPL-3.0, excluded under LIC-03).
