/**
 * The job service — FR-220 to FR-230, INV-3, DC-07, INV-6.
 *
 * The one place the queue and the database are touched. Routes ask it to accept an upload,
 * report a job, or hand over a download; workers ask it for a job and tell it how the job
 * ended; the sweep asks it to clear what is due. None of them hold state of their own
 * between calls, so any number of each can run as separate processes over one store.
 *
 * ## A job's life, and where its files go
 *
 *   1. **Receiving.** The record is written first, with a deadline for deletion, and only
 *      then the job's private directory. Whatever happens next — a refused upload, a
 *      process killed mid-write — the sweep can find the directory from the record.
 *   2. **Queued**, once the upload is inside the size cap (FR-221) and inspection has found
 *      a format the operation accepts and nothing hostile in it (FR-220, SEC-04, SEC-05).
 *      A refused upload is deleted at once, record and files, and its quota returned.
 *   3. **Running**, claimed by one worker under a lease of the job timeout plus a grace.
 *   4. **Completed** or **failed**. A failed job's files are deleted at once; a completed
 *      job's are deleted at the retention deadline (FR-225) or when it is downloaded,
 *      whichever is first.
 *   5. **Downloaded** — once, with a token issued at submission (FR-230) — and deleted.
 *
 * The sweep (FR-226) does not depend on any of this finishing: it fails jobs whose lease
 * has run out, whatever claimed them; deletes every job's files once their deadline has
 * passed, whatever state the job is in; and deletes anything in the work directory that no
 * record accounts for.
 */

import { mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  createError,
  noAnalytics,
  quotaTierOf,
  report,
  type ErrorKind,
  type FormatId,
  type QuotaScope,
  type ToolAnalytics,
  type ToolError,
} from '@misterpdf/core';
import { SCRATCH_INPUT, SCRATCH_OUTPUT, allowlistOf, refusalFor, type JobSandbox } from '@misterpdf/engines';

import { inspectUpload, type DecompressionLimits } from '../../intake/inspect.js';
import { digest, isDownloadToken, isJobId, newDownloadToken, newJobId } from './identifiers.js';
import { OPERATIONS, type Operation } from './operations.js';
import { JobStore, type JobRecord } from './store.js';

export interface JobServiceSettings {
  /** Ephemeral storage for job files (`API_WORK_DIR`, DC-08). */
  readonly workDir: string;
  readonly maxUploadBytes: number;
  readonly jobTimeoutMs: number;
  readonly jobLeaseGraceMs: number;
  /** FR-225: how long a completed job's output is kept if nobody downloads it. */
  readonly retentionMs: number;
  /** FR-228: the default. An operator setting in the store overrides it at runtime. */
  readonly conversionsPerIpPerDay: number;
  readonly decompression: DecompressionLimits;
  /**
   * The hosts an address may name (`ENGINE_HTML_RENDER_ALLOWED_HOSTS`, SEC-06), so an address
   * the renderer would refuse is refused at submission rather than after a wait in the queue.
   * The renderer checks again, on every request the page makes: this is the early answer,
   * not the guard.
   */
  readonly renderAllowedHosts: readonly string[];
  /**
   * Where the service reports what only it knows — FR-715: a request refused because an
   * allowance ran out. Through `report`, so a failing collector cannot fail a submission.
   * Absent, nothing is reported; the worker processes, which refuse nothing, pass none.
   */
  readonly analytics?: ToolAnalytics;
  /** The clock. The suites move it; nothing else does. */
  readonly now?: () => number;
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ToolError };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const refused = <T>(error: ToolError): Result<T> => ({ ok: false, error });

/** What a client is told about a job. Never a file name or anything read out of the file. */
export interface JobView {
  readonly id: string;
  readonly status: 'queued' | 'running' | 'completed' | 'downloaded' | 'failed' | 'expired';
  /** Queued jobs ahead of this one (FR-224). */
  readonly position?: number;
  readonly error?: ToolError;
  /**
   * How far a running job has got, where its work is page by page (FR-208): pages finished
   * and pages in all. Counts only, so it says nothing about the document but its length.
   */
  readonly progress?: { readonly unit: 'page'; readonly done: number; readonly total: number };
}

export interface Submission {
  readonly job: JobView;
  /** The single-use download token. Given out once, here, and stored only as a digest. */
  readonly downloadToken: string;
}

interface SubmitBase {
  readonly operation: string;
  /** Who is asking, already reduced to the unit the quota counts (FR-228). */
  readonly client: string;
}

/** A file to convert. */
export interface UploadSubmission extends SubmitBase {
  /** The file's bytes as they arrive. Iterated once; abandoned when the cap is reached. */
  readonly content: AsyncIterable<Uint8Array>;
  /** What the request said its body would be, if it said. Only used to state a refused size. */
  readonly declaredBytes?: number;
  readonly address?: never;
}

/** A web address to render, for an operation that takes one (FR-207). */
export interface AddressSubmission extends SubmitBase {
  readonly address: string;
  readonly content?: never;
}

export type SubmitRequest = UploadSubmission | AddressSubmission;

/**
 * Where an address job's address is kept: in the job's own directory, beside where an upload
 * would be, so it is deleted with the job by every path that deletes a job's files (FR-225,
 * FR-226) — and never in the job store, which outlives the files. A job has exactly one of
 * this and `SCRATCH_INPUT`.
 */
export const SCRATCH_ADDRESS = 'address.txt'; // config-exempt: a file name inside the job's directory, not a tunable

export interface ClaimedJob {
  readonly id: string;
  readonly operation: Operation;
  /** The job's private directory, holding `SCRATCH_INPUT`. */
  readonly scratch: string;
  /** What inspection found the input to be, as the operation reads it (FR-220). */
  readonly inputFormat: FormatId;
}

export type Download =
  | {
      readonly kind: 'ready';
      readonly file: string;
      readonly bytes: number;
      readonly format: FormatId;
      /** Delete the job's files. Call once the response has ended, however it ended. */
      readonly release: () => Promise<void>;
    }
  | { readonly kind: 'pending'; readonly job: JobView };

export interface SweepReport {
  /** Jobs failed because their worker's lease ran out. */
  readonly abandoned: number;
  /** Jobs whose files were deleted because their deadline had passed. */
  readonly purged: number;
  /** Directories in the work directory no record accounted for. */
  readonly orphans: number;
  /** Sandboxes still running past any job's deadline, killed. */
  readonly sandboxes: number;
}

/** The operator setting that overrides the per-address quota (DC-09). */
export const QUOTA_SETTING = 'conversions-per-ip-per-day';
const QUOTA_BOUNDS = { min: 1, max: 100_000 } as const;

const UNKNOWN_JOB = createError('InvalidInput', { expectation: 'job-identifier' });
const UNKNOWN_DOWNLOAD = createError('InvalidInput', { expectation: 'download-link' });
const ABANDONED = createError('Internal', {});

const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

function errorOf(job: JobRecord): ToolError | undefined {
  if (job.errorKind === null) return undefined;
  return { kind: job.errorKind as ErrorKind, detail: JSON.parse(job.errorDetail ?? '{}') as never } as ToolError;
}

export class JobService {
  private readonly store: JobStore;
  private readonly now: () => number;
  private readonly jobsDir: string;

  constructor(storeFile: string, private readonly settings: JobServiceSettings) {
    this.store = new JobStore(storeFile);
    this.now = settings.now ?? Date.now;
    this.jobsDir = path.join(settings.workDir, 'jobs');
  }

  close(): void {
    this.store.close();
  }

  private scratchOf(id: string): string {
    return path.join(this.jobsDir, id);
  }

  // ---- submission -----------------------------------------------------------------------

  async submit(request: SubmitRequest): Promise<Result<Submission>> {
    const operation = OPERATIONS.get(request.operation);
    if (operation === undefined) return refused(createError('InvalidInput', { expectation: 'operation' }));

    const now = this.now();
    const client = digest(request.client);
    const day = dayOf(now);
    if (!this.store.spendQuota(client, day, this.dailyQuota())) {
      const scope: QuotaScope = 'anonymous-daily';
      // FR-715. The tier is derived from the scope rather than written here, so free against
      // paid is decided in one place for every service that will refuse on a quota.
      report(this.settings.analytics ?? noAnalytics, { type: 'quota-exhausted', tier: quotaTierOf(scope), scope });
      return refused(createError('QuotaExceeded', { scope }));
    }

    const cap = this.settings.maxUploadBytes;
    if (request.content !== undefined && request.declaredBytes !== undefined && request.declaredBytes > cap) {
      this.store.refundQuota(client, day);
      return refused(createError('FileTooLarge', { limitBytes: cap, actualBytes: request.declaredBytes }));
    }

    const id = newJobId();
    const token = newDownloadToken();
    // The longest a job can legitimately exist before it completes: received, queued, run.
    // Its files are deleted then whatever state it is in, so a job nobody ever ran is
    // still cleared (FR-226).
    const lifetime = this.settings.jobTimeoutMs + this.settings.jobLeaseGraceMs + this.settings.retentionMs;
    this.store.insertReceiving({ id, operation: operation.id, downloadHash: digest(token), createdAt: now, purgeAt: now + lifetime });

    const outcome =
      request.address === undefined
        ? await this.receive(id, request, cap, operation)
        : await this.receiveAddress(id, request.address, operation);
    if (!outcome.ok) {
      await this.discard(id);
      this.store.refundQuota(client, day);
      return refused(outcome.error);
    }
    if (!this.store.markQueued(id, outcome.value, this.now() + lifetime)) {
      await this.discard(id);
      return refused(createError('Internal', {}));
    }
    return ok({ job: this.view(id), downloadToken: token });
  }

  /**
   * Keep an address for an operation that renders one, once SEC-06's rule on the address
   * itself allows it. What it resolves to, and everything the page asks for, is the
   * renderer's to check when it runs: a name's answer now says nothing about its answer then.
   */
  private async receiveAddress(id: string, address: string, operation: Operation): Promise<Result<FormatId>> {
    if (operation.takesAddress !== true) return refused(createError('InvalidInput', { expectation: 'file-selection' }));
    if (refusalFor(address, allowlistOf(this.settings.renderAllowedHosts)) !== undefined) {
      return refused(createError('InvalidInput', { expectation: 'web-address' }));
    }
    const scratch = this.scratchOf(id);
    await mkdir(this.jobsDir, { recursive: true, mode: 0o700 });
    await mkdir(scratch, { mode: 0o700 });
    await writeFile(path.join(scratch, SCRATCH_ADDRESS), address, { mode: 0o600, flag: 'wx' });
    return ok('html');
  }

  /** Write the upload under the cap, then inspect it. The format, or why it was refused. */
  private async receive(id: string, request: UploadSubmission, cap: number, operation: Operation): Promise<Result<FormatId>> {
    const scratch = this.scratchOf(id);
    await mkdir(this.jobsDir, { recursive: true, mode: 0o700 });
    await mkdir(scratch, { mode: 0o700 });
    const input = path.join(scratch, SCRATCH_INPUT);
    const handle = await open(input, 'wx', 0o600);
    let received = 0;
    try {
      for await (const chunk of request.content) {
        received += chunk.length;
        if (received > cap) {
          const actual = Math.max(received, request.declaredBytes ?? 0);
          return refused(createError('FileTooLarge', { limitBytes: cap, actualBytes: actual }));
        }
        await handle.write(chunk);
      }
    } catch {
      return refused(createError('InvalidInput', { expectation: 'file-selection' }));
    } finally {
      await handle.close();
    }
    if (received === 0) return refused(createError('InvalidInput', { expectation: 'file-selection' }));

    const inspection = await inspectUpload(await readFile(input), this.settings.decompression);
    if (!inspection.ok) return refused(inspection.error);
    const format = operation.readsAs?.[inspection.format] ?? inspection.format;
    if (!operation.accepts.includes(format)) {
      return refused(createError('UnsupportedFormat', { detected: format, accepted: operation.accepts }));
    }
    return ok(format);
  }

  /** A refused upload leaves nothing: not its files, not its record. */
  private async discard(id: string): Promise<void> {
    await rm(this.scratchOf(id), { recursive: true, force: true });
    this.store.deleteJob(id);
  }

  // ---- status ---------------------------------------------------------------------------

  status(id: string): Result<JobView> {
    if (!isJobId(id) || this.store.find(id) === undefined) return refused(UNKNOWN_JOB);
    return ok(this.view(id));
  }

  private view(id: string): JobView {
    const job = this.store.find(id);
    if (job === undefined) return { id, status: 'expired' };
    const status = job.status === 'receiving' ? 'queued' : job.status;
    const error = errorOf(job);
    return {
      id,
      status,
      ...(status === 'queued' ? { position: this.store.positionOf(id) } : {}),
      ...(status === 'running' && job.progressDone !== null && job.progressTotal !== null
        ? { progress: { unit: 'page' as const, done: job.progressDone, total: job.progressTotal } }
        : {}),
      ...(error === undefined ? {} : { error }),
    };
  }

  // ---- workers --------------------------------------------------------------------------

  /** The next queued job for `worker`, or nothing. Never the same job to two workers. */
  claim(worker: string): ClaimedJob | undefined {
    const now = this.now();
    const job = this.store.claim(worker, now, now + this.settings.jobTimeoutMs + this.settings.jobLeaseGraceMs);
    if (job === undefined) return undefined;
    const operation = OPERATIONS.get(job.operation);
    if (operation === undefined) {
      this.store.finish(job.id, worker, { status: 'failed', errorKind: 'Internal', errorDetail: '{}', now, purgeAt: now });
      return undefined;
    }
    // The format intake recorded, as one this operation accepts; anything else is a record
    // that did not come from intake, and is failed rather than run.
    const inputFormat = operation.accepts.find((accepted) => accepted === job.inputFormat);
    if (inputFormat === undefined) {
      this.store.finish(job.id, worker, { status: 'failed', errorKind: 'Internal', errorDetail: '{}', now, purgeAt: now });
      return undefined;
    }
    return { id: job.id, operation, scratch: this.scratchOf(job.id), inputFormat };
  }

  /** The worker finished the job. False when it no longer held it — the sweep had taken it. */
  async complete(id: string, worker: string): Promise<boolean> {
    try {
      const output = await stat(path.join(this.scratchOf(id), SCRATCH_OUTPUT));
      if (!output.isFile()) throw new Error('no output');
    } catch {
      return this.fail(id, worker, createError('EngineFailure', { capability: 'isolation', exitCode: 0 }));
    }
    const now = this.now();
    return this.store.finish(id, worker, { status: 'completed', now, purgeAt: now + this.settings.retentionMs });
  }

  /**
   * How far a running job has got, from the worker holding it: `done` of `total` pages
   * (FR-208). Whole numbers with `done` no more than `total` are recorded and anything else
   * is not, so a status answer never carries a count that cannot be true. False when the
   * count was refused or the worker no longer holds the job.
   */
  progress(id: string, worker: string, progress: { readonly done: number; readonly total: number }): boolean {
    const { done, total } = progress;
    if (!Number.isSafeInteger(done) || !Number.isSafeInteger(total) || total < 1 || done < 0 || done > total) return false;
    return this.store.recordProgress(id, worker, done, total);
  }

  /** The job failed. Its files are deleted now: there is nothing in them anyone may fetch. */
  async fail(id: string, worker: string, error: ToolError): Promise<boolean> {
    const now = this.now();
    const held = this.store.finish(id, worker, {
      status: 'failed',
      errorKind: error.kind,
      errorDetail: JSON.stringify(error.detail),
      now,
      purgeAt: now,
    });
    await this.purge(id);
    return held;
  }

  // ---- downloads ------------------------------------------------------------------------

  /** Spend a download token (FR-230). Works once; a second request finds nothing. */
  async openDownload(token: string): Promise<Result<Download>> {
    if (!isDownloadToken(token)) return refused(UNKNOWN_DOWNLOAD);
    const hash = digest(token);
    const job = this.store.consumeDownload(hash, this.now());
    if (job === undefined) {
      const existing = this.store.findByDownload(hash);
      if (existing !== undefined && ['receiving', 'queued', 'running'].includes(existing.status)) {
        return ok({ kind: 'pending', job: this.view(existing.id) });
      }
      return refused(UNKNOWN_DOWNLOAD);
    }
    const operation = OPERATIONS.get(job.operation);
    const file = path.join(this.scratchOf(job.id), SCRATCH_OUTPUT);
    let bytes: number;
    try {
      bytes = (await stat(file)).size;
    } catch {
      await this.purge(job.id);
      return refused(UNKNOWN_DOWNLOAD);
    }
    const input = (job.inputFormat ?? 'pdf') as FormatId;
    return ok({
      kind: 'ready',
      file,
      bytes,
      format: operation === undefined ? input : operation.outputFormat(input),
      release: () => this.purge(job.id),
    });
  }

  // ---- retention ------------------------------------------------------------------------

  private async purge(id: string): Promise<void> {
    await rm(this.scratchOf(id), { recursive: true, force: true });
    this.store.markPurged(id, this.now());
  }

  /**
   * The sweep (FR-226). Independent of every other path: it needs no job to have finished,
   * no worker to be alive, and no download to have happened.
   */
  async sweep(sandbox?: JobSandbox): Promise<SweepReport> {
    const now = this.now();
    const abandoned = this.store.abandonRunning(now, ABANDONED.kind, JSON.stringify(ABANDONED.detail));

    const due = this.store.duePurge(now);
    for (const job of due) await this.purge(job.id);

    let orphans = 0;
    const accounted = this.store.unpurgedIds();
    let entries: string[] = [];
    try {
      entries = await readdir(this.jobsDir);
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (accounted.has(entry)) continue;
      await rm(path.join(this.jobsDir, entry), { recursive: true, force: true });
      orphans += 1;
    }

    let sandboxes = 0;
    if (sandbox !== undefined) {
      const reaped = await sandbox.reapStale(this.settings.jobTimeoutMs + this.settings.jobLeaseGraceMs, {
        signal: new AbortController().signal,
      });
      if (reaped.status === 'completed') sandboxes = reaped.value;
    }

    this.store.forgetQuotaBefore(dayOf(now));
    this.store.forgetPurgedBefore(now - this.settings.retentionMs);
    return { abandoned, purged: due.length, orphans, sandboxes };
  }

  // ---- quota ----------------------------------------------------------------------------

  /** The per-address daily quota in force now: the operator's setting, or the default. */
  dailyQuota(): number {
    return this.store.setting(QUOTA_SETTING) ?? this.settings.conversionsPerIpPerDay;
  }

  /**
   * Change the quota without a redeployment or a restart (FR-228, DC-09). Takes effect on
   * the next request any process counts. `undefined` returns to the configured default.
   */
  setDailyQuota(value: number | undefined): Result<number> {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < QUOTA_BOUNDS.min || value > QUOTA_BOUNDS.max)) {
      return refused(createError('InvalidInput', { expectation: 'numeric-value' }));
    }
    this.store.setSetting(QUOTA_SETTING, value);
    return ok(this.dailyQuota());
  }

  /** A job's record, for the suites and for operations. Holds no file content. */
  record(id: string): JobRecord | undefined {
    return this.store.find(id);
  }
}
