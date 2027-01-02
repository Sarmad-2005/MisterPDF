# @misterpdf/api

The server tier: HTTP surface, job queue and lifecycle, isolated per-job execution,
retention sweep, and (later) accounts, entitlements and the versioned programmatic
interface.

## Processes

Built by `make build` into `dist/`, one module per process, each configured entirely from the
environment through `@misterpdf/config/api` (every variable is in `.env.example`).

| Process | Does |
| --- | --- |
| `node dist/server.js` | HTTP surface, and the retention sweep on its own timer (FR-226) |
| `node dist/worker.js` | Claims jobs and runs each in its own container. Refuses to start unless the sandbox and every engine answer, inside the engines image and the layout image |
| `node dist/settings.js` | Operator settings that change at runtime, without a restart (FR-228, DC-09) |

Any number of servers and workers may run over one `QUEUE_URL`. That store is the only
state they share (DC-07).

## Layout

```
src/routes/          HTTP handlers. Validate, delegate, answer. No queue, no database, no engine.
src/services/jobs/   The job service: the only code that touches the store. Services call engines.
src/intake/          Upload inspection: format by content, bomb and entity refusal (FR-220, SEC-04, SEC-05).
src/main/            Entry points. The only code that reads configuration.
```

## A job's life

Upload → size cap (FR-221) → inspection by content → queued → claimed by one worker → run
in a container with no network, a non-root user, a read-only filesystem except its scratch
directory, and memory, CPU, process and time limits (FR-227, FR-223) → completed or failed
→ downloaded once with a 256-bit token (FR-230) → deleted. Failed jobs are deleted at once;
unfetched outputs at the retention deadline; and the sweep clears every job past its
deadline whatever state it is in, plus anything no record accounts for (FR-225, FR-226).

## Operations

| Operation | Accepts, by content | Does |
| --- | --- | --- |
| `word-to-pdf` | docx, doc, odt, rtf, txt | FR-202 |
| `excel-to-pdf` | xlsx, xls, ods, csv | FR-204. Content cannot tell CSV from other text, so a text upload is read as CSV |
| `powerpoint-to-pdf` | pptx, ppt, odp | FR-206 |
| `ocr-pdf` | pdf | FR-208. Scans qpdf does not decode (fax, JBIG2, JPEG 2000) are drawn by PDFium and read like the rest |
| `pdf-to-word` | pdf | FR-201. Docling, in the layout image, reflows the PDF as HTML, and LibreOffice imports that as `.docx`; LibreOffice never opens the PDF. Refused as `scanned-document` and as `too-many-pages` past `ENGINE_LAYOUT_REFLOW_MAX_PAGES` |
| `pdf-to-powerpoint` | pdf | FR-205. A PDF whose every page is a scan is refused as `scanned-document` |
| `repair-pdf` | pdf | FR-210. qpdf rebuilds the cross-reference table and trailer and writes back every object it can read; where it had to invent the trailer, a second run gives it the `/Size` qpdf's writer leaves out. The document's own metadata is kept. Nothing to rebuild is `CorruptDocument` |
| `pdf-to-excel` | pdf | FR-203. Docling, in the layout image (`ENGINE_LAYOUT_IMAGE`), recognises the tables, and the workbook is written in `packages/engines`. Refused as `scanned-document`, as `too-many-pages` past `ENGINE_LAYOUT_MAX_PAGES`, and as `no-tables` when none is found |
| `html-to-pdf` | html, txt; or an address | FR-207. Chromium prints pasted markup, or the page at an address, and qpdf removes what the browser wrote about itself. Content cannot tell a fragment of markup from other text, so text is read as markup. See [HTML to PDF and SEC-06](#html-to-pdf-and-sec-06) |
| `echo` | any document | Returns its input unchanged; proves the pipeline |

A conversion is two engine calls, both within the job's 120 seconds (FR-223), each engine
program in a container of its own: LibreOffice converts, then qpdf removes what LibreOffice
wrote about itself. Its name, version and creating application, the moment of conversion,
its XMP packet and its private trailer entry would otherwise reach whoever the user sends
the document to (FR-801, FR-802). The input's own title, author, subject and keywords are
kept (FR-800). LibreOffice does not carry the input's creation and modification dates into
the PDF, so the output has none.

A conversion from PDF runs the other way round. qpdf reads the document's own title, author,
subject, keywords and dates, and checks that the pages are not all scans. Then LibreOffice
converts it, and the adapter rewrites the office package it wrote. The core properties
become exactly what the PDF said, because LibreOffice's PDF import drops them (FR-800).
Its name, version and platform come out of the extended properties, its name comes out of
the theme, and every ZIP entry's timestamp is set to the 1980 epoch instead of the moment
of conversion (FR-801, FR-802). PDF to Word and PDF to Excel take the layout engine's
reading of the PDF instead of LibreOffice's PDF import: see [OI-04](../../docs/OI-04-findings.md).

### HTML to PDF and SEC-06

An HTML-to-PDF tool that fetches what it is told to will be pointed at internal services and
the cloud metadata address. So the renderer fetches by **allowlist**, never by blocklist:

- `ENGINE_HTML_RENDER_ALLOWED_HOSTS` names the hosts, exactly. No wildcards, and empty — the
  default — means nothing at all is fetched: markup still renders, without what it links to,
  and no address is accepted.
- An address is refused at submission, as `invalid_input` with `web-address`, unless it is
  `http` or `https` with no credentials, its host is on the list, and the host is not a
  private, loopback, link-local or otherwise non-public address — allowlisted or not.
- The browser runs in a job container with no network, its own network stack pointed at
  nothing. Every request a page makes — the page, everything it names, every redirect — is
  paused over the DevTools pipe and handed to the egress guard
  (`packages/engines/src/chromium/egress.ts`) outside the container. The guard checks the
  address again, resolves the name itself, refuses it if any answer is non-public, and
  connects to the address it checked, so a name cannot answer differently when the browser
  connects (DNS rebinding). A redirect is passed back to the browser, whose next request is
  checked like the first — a public page that redirects to `169.254.169.254` fails the job as
  `invalid_input` with `web-address`, and the metadata address is never asked.
- `GET` and `HEAD` only. No cookie or credential travels either way. What one render fetches
  is bounded by `ENGINE_HTML_RENDER_MAX_FETCH_MB`, after decompression, and
  `ENGINE_HTML_RENDER_MAX_REQUESTS`.

The address is kept in the job's own directory, never in the job store, and is deleted with
the job's files.

## HTTP

```
POST /v1/operations/:op      multipart, one part named "file"  →  202 { job, downloadUrl }
                             or, for html-to-pdf, JSON { "url": ... }
GET  /v1/jobs/:id            → 200 { job: { status, position?, progress?, error? } }
GET  /v1/downloads/:token    → 200 the output, once; 409 while not ready; 404 after
```

A running job that works page by page (OCR PDF) carries `progress: { unit: "page", done,
total }`, updated as each page is recognised (FR-208). Counts only; it is absent for every
other job, and once the job has ended.

A failed job's `error` is the same payload every refusal carries — `{ code, message,
retryable, detail }` (CI-08) — so a client matches on one stable code whichever way the
failure reached it.

### Browsers

The site and the API are different origins. A request whose `Origin` is listed in
`API_ALLOWED_ORIGINS` is answered with `Access-Control-Allow-Origin` naming it, and a
preflight from it gets `204`; any other origin gets no CORS headers, and the browser withholds
the answer from the page. Never `*`: a download link is a credential (FR-230). Programmatic
callers send no `Origin` and are unaffected.

The server-tier routes in `apps/web` call these three
endpoints through `runServerJob` in `packages/ui`. Each route's id is the operation it
submits to, and `services/jobs/operations.test.ts` fails if a registry entry and its
operation disagree about the formats they accept.
