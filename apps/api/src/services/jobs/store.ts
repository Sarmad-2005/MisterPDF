/**
 * The job store — FR-222, FR-225, FR-226, FR-228, FR-230, DC-07, DC-08.
 *
 * Job records, the per-address counters and the operator's settings, in one SQLite file
 * that every server and worker process on the host opens. That file is the only state they
 * share: a worker holds nothing between jobs, so a second worker is a second process and
 * nothing else (DC-07). SQLite serialises writers across processes, and every operation
 * here that decides who gets something — a job claimed, a download consumed, a unit of
 * quota spent — is a single conditional statement or an immediate transaction, so two
 * processes asking at once get one answer each and never the same one.
 *
 * No file content is stored here, and nothing read out of a document (DC-08, SEC-11):
 * formats, timestamps, an error's kind and its enumerated detail. Download tokens are
 * stored as their SHA-256, so the file is not a list of working links. Client addresses
 * are stored as a digest, keyed by day, and swept when the day is over.
 *
 * INV-3: this module is the queue and the database, and only `services/` may import it.
 */

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** How long a process waits for another's write to finish before giving up. */
const BUSY_TIMEOUT_MS = 10_000; // config-exempt: lock wait for a local file, not a product limit

export type JobStatus = 'receiving' | 'queued' | 'running' | 'completed' | 'downloaded' | 'failed' | 'expired';

export interface JobRecord {
  readonly id: string;
  readonly operation: string;
  readonly status: JobStatus;
  readonly inputFormat: string | null;
  readonly createdAt: number;
  readonly claimedBy: string | null;
  readonly attempts: number;
  readonly leaseExpiresAt: number | null;
  readonly finishedAt: number | null;
  readonly errorKind: string | null;
  readonly errorDetail: string | null;
  readonly purgeAt: number;
  readonly purgedAt: number | null;
  /** Pages finished and pages in all, while a page-by-page job runs (FR-208). Counts only. */
  readonly progressDone: number | null;
  readonly progressTotal: number | null;
}

interface Row {
  readonly [column: string]: unknown;
}

const SCHEMA = `
  create table if not exists jobs (
    id text primary key,
    operation text not null,
    status text not null,
    input_format text,
    created_at integer not null,
    claimed_by text,
    attempts integer not null default 0,
    lease_expires_at integer,
    finished_at integer,
    error_kind text,
    error_detail text,
    download_hash text not null unique,
    downloaded_at integer,
    purge_at integer not null,
    purged_at integer,
    sequence integer not null,
    progress_done integer,
    progress_total integer
  );
  create index if not exists jobs_queue on jobs (status, sequence);
  create index if not exists jobs_purge on jobs (purged_at, purge_at);
  create table if not exists quota (
    client text not null,
    day text not null,
    used integer not null,
    primary key (client, day)
  );
  create table if not exists settings (
    name text primary key,
    value integer not null
  );
`;

const record = (row: Row): JobRecord => ({
  id: String(row['id']),
  operation: String(row['operation']),
  status: String(row['status']) as JobStatus,
  inputFormat: row['input_format'] === null ? null : String(row['input_format']),
  createdAt: Number(row['created_at']),
  claimedBy: row['claimed_by'] === null ? null : String(row['claimed_by']),
  attempts: Number(row['attempts']),
  leaseExpiresAt: row['lease_expires_at'] === null ? null : Number(row['lease_expires_at']),
  finishedAt: row['finished_at'] === null ? null : Number(row['finished_at']),
  errorKind: row['error_kind'] === null ? null : String(row['error_kind']),
  errorDetail: row['error_detail'] === null ? null : String(row['error_detail']),
  purgeAt: Number(row['purge_at']),
  purgedAt: row['purged_at'] === null ? null : Number(row['purged_at']),
  progressDone: row['progress_done'] === null || row['progress_done'] === undefined ? null : Number(row['progress_done']),
  progressTotal: row['progress_total'] === null || row['progress_total'] === undefined ? null : Number(row['progress_total']),
});

/**
 * Columns added after the table was first created, for a file an earlier version made.
 * `create table if not exists` leaves an existing table as it was, so each is added here if
 * missing. Only ever added, never removed or retyped: an older process still running against
 * the same file ignores a column it does not know.
 */
const ADDED_COLUMNS: readonly (readonly [name: string, type: string])[] = [
  ['progress_done', 'integer'],
  ['progress_total', 'integer'],
];

export class JobStore {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`pragma busy_timeout = ${BUSY_TIMEOUT_MS}`);
    this.db.exec('pragma journal_mode = wal');
    this.db.exec('pragma synchronous = normal');
    this.immediate(() => {
      this.db.exec(SCHEMA);
      const present = new Set((this.db.prepare('pragma table_info(jobs)').all() as Row[]).map((column) => String(column['name'])));
      for (const [name, type] of ADDED_COLUMNS) {
        if (!present.has(name)) this.db.exec(`alter table jobs add column ${name} ${type}`);
      }
    });
  }

  /** Idempotent: a second close is a no-op. */
  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  /** Run `work` in an immediate transaction: no other process writes until it commits. */
  private immediate<T>(work: () => T): T {
    this.db.exec('begin immediate');
    try {
      const result = work();
      this.db.exec('commit');
      return result;
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  // ---- jobs -----------------------------------------------------------------------------

  /** A job being received: recorded before any byte is written, so the sweep can always find it. */
  insertReceiving(job: { id: string; operation: string; downloadHash: string; createdAt: number; purgeAt: number }): void {
    this.immediate(() => {
      const next = this.db.prepare('select coalesce(max(sequence), 0) + 1 as next from jobs').get() as Row;
      this.db
        .prepare(
          `insert into jobs (id, operation, status, created_at, download_hash, purge_at, sequence)
           values (?, ?, 'receiving', ?, ?, ?, ?)`,
        )
        .run(job.id, job.operation, job.createdAt, job.downloadHash, job.purgeAt, Number(next['next']));
    });
  }

  /** A received, inspected job joins the queue. */
  markQueued(id: string, inputFormat: string, purgeAt: number): boolean {
    return (
      this.db
        .prepare(`update jobs set status = 'queued', input_format = ?, purge_at = ? where id = ? and status = 'receiving'`)
        .run(inputFormat, purgeAt, id).changes === 1
    );
  }

  /** A job that was refused at upload: its record goes now, its files with it. */
  deleteJob(id: string): void {
    this.db.prepare('delete from jobs where id = ?').run(id);
  }

  find(id: string): JobRecord | undefined {
    const row = this.db.prepare('select * from jobs where id = ?').get(id) as Row | undefined;
    return row === undefined ? undefined : record(row);
  }

  /** How many queued jobs are ahead of this one (FR-224). */
  positionOf(id: string): number {
    const row = this.db
      .prepare(
        `select count(*) as ahead from jobs where status = 'queued'
         and sequence < (select sequence from jobs where id = ?)`,
      )
      .get(id) as Row;
    return Number(row['ahead']);
  }

  /**
   * Give the oldest queued job to `worker`, or nothing. One statement inside an immediate
   * transaction: two workers asking at once can never be given the same job.
   */
  claim(worker: string, now: number, leaseExpiresAt: number): JobRecord | undefined {
    return this.immediate(() => {
      const row = this.db
        .prepare(
          `update jobs set status = 'running', claimed_by = ?, attempts = attempts + 1, lease_expires_at = ?,
             progress_done = null, progress_total = null
           where id = (select id from jobs where status = 'queued' and purge_at > ? order by sequence limit 1)
             and status = 'queued'
           returning *`,
        )
        .get(worker, leaseExpiresAt, now) as Row | undefined;
      return row === undefined ? undefined : record(row);
    });
  }

  /** Record how far a running job has got, if `worker` still holds it. False otherwise. */
  recordProgress(id: string, worker: string, done: number, total: number): boolean {
    return (
      this.db
        .prepare(`update jobs set progress_done = ?, progress_total = ? where id = ? and status = 'running' and claimed_by = ?`)
        .run(done, total, id, worker).changes === 1
    );
  }

  /** Record a finished job, if `worker` still holds it. False when the lease was taken from it. */
  finish(
    id: string,
    worker: string,
    outcome: { status: 'completed' | 'failed'; errorKind?: string; errorDetail?: string; now: number; purgeAt: number },
  ): boolean {
    return (
      this.db
        .prepare(
          `update jobs set status = ?, finished_at = ?, error_kind = ?, error_detail = ?, purge_at = ?, lease_expires_at = null
           where id = ? and status = 'running' and claimed_by = ?`,
        )
        .run(outcome.status, outcome.now, outcome.errorKind ?? null, outcome.errorDetail ?? null, outcome.purgeAt, id, worker)
        .changes === 1
    );
  }

  /**
   * Spend a download token: the one job it names, if that job is completed, unspent,
   * unexpired and still holds its files. Marked downloaded and due for deletion now, in the
   * same statement, so a second request with the same token finds nothing (FR-230).
   */
  consumeDownload(downloadHash: string, now: number): JobRecord | undefined {
    const row = this.db
      .prepare(
        `update jobs set status = 'downloaded', downloaded_at = ?, purge_at = ?
         where download_hash = ? and status = 'completed' and downloaded_at is null
           and purged_at is null and purge_at > ?
         returning *`,
      )
      .get(now, now, downloadHash, now) as Row | undefined;
    return row === undefined ? undefined : record(row);
  }

  /** The job a token names, whatever its state. For telling "not ready" from "gone". */
  findByDownload(downloadHash: string): JobRecord | undefined {
    const row = this.db.prepare('select * from jobs where download_hash = ?').get(downloadHash) as Row | undefined;
    return row === undefined ? undefined : record(row);
  }

  /**
   * Jobs whose worker has stopped answering: running past their lease. Failed, and due for
   * deletion now, whoever claimed them.
   */
  abandonRunning(now: number, errorKind: string, errorDetail: string): number {
    return this.db
      .prepare(
        `update jobs set status = 'failed', finished_at = ?, error_kind = ?, error_detail = ?, purge_at = ?
         where status = 'running' and lease_expires_at <= ?`,
      )
      .run(now, errorKind, errorDetail, now, now).changes as number;
  }

  /** Jobs whose files are due for deletion and not yet deleted. */
  duePurge(now: number): JobRecord[] {
    return (this.db.prepare('select * from jobs where purged_at is null and purge_at <= ?').all(now) as Row[]).map(record);
  }

  /** Record a job's files as deleted. A job that never finished is expired with them. */
  markPurged(id: string, now: number): void {
    this.db
      .prepare(
        `update jobs set purged_at = ?,
           status = case when status in ('receiving', 'queued', 'completed') then 'expired' else status end
         where id = ? and purged_at is null`,
      )
      .run(now, id);
  }

  /** Every job id whose files may still exist. Anything else in the work directory is an orphan. */
  unpurgedIds(): Set<string> {
    return new Set((this.db.prepare('select id from jobs where purged_at is null').all() as Row[]).map((row) => String(row['id'])));
  }

  /** Records of jobs long finished with, which no longer hold anything but their status. */
  forgetPurgedBefore(before: number): void {
    this.db.prepare('delete from jobs where purged_at is not null and purged_at < ?').run(before);
  }

  // ---- quota ----------------------------------------------------------------------------

  /** Spend one of `client`'s conversions for `day`, if fewer than `limit` are spent. */
  spendQuota(client: string, day: string, limit: number): boolean {
    const row = this.db
      .prepare(
        `insert into quota (client, day, used) values (?, ?, 1)
         on conflict (client, day) do update set used = used + 1 where used < ?
         returning used`,
      )
      .get(client, day, limit) as Row | undefined;
    return row !== undefined && Number(row['used']) <= limit;
  }

  /** Give one back: the upload it was spent on was refused before it became a job. */
  refundQuota(client: string, day: string): void {
    this.db.prepare('update quota set used = used - 1 where client = ? and day = ? and used > 0').run(client, day);
  }

  forgetQuotaBefore(day: string): void {
    this.db.prepare('delete from quota where day < ?').run(day);
  }

  // ---- settings -------------------------------------------------------------------------

  setting(name: string): number | undefined {
    const row = this.db.prepare('select value from settings where name = ?').get(name) as Row | undefined;
    return row === undefined ? undefined : Number(row['value']);
  }

  setSetting(name: string, value: number | undefined): void {
    if (value === undefined) this.db.prepare('delete from settings where name = ?').run(name);
    else this.db.prepare('insert into settings (name, value) values (?, ?) on conflict (name) do update set value = excluded.value').run(name, value);
  }
}
