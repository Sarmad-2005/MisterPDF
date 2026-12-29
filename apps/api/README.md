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
| `node dist/worker.js` | Claims jobs and runs each in its own container. Refuses to start without a working sandbox |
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

## HTTP

```
POST /v1/operations/echo     multipart, one part named "file"  →  202 { job, downloadUrl }
GET  /v1/jobs/:id            → 200 { job: { status, position?, error? } }
GET  /v1/downloads/:token    → 200 the output, once; 409 while not ready; 404 after
```
