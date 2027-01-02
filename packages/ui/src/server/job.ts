/**
 * A server-tier run, from the browser — FR-200, FR-222, FR-224, FR-230, UI-04, UI-10.
 *
 * The counterpart of `runTool` for the tools that cannot run on the device. Three requests
 * and a loop: upload the file, ask after the job until it is finished, fetch the result
 * once. Like the worker bridge it never throws and never rejects; it resolves to
 * `completed`, `aborted` or `failed`, and a failure always carries a kind from the taxonomy,
 * whether it came from the server, from the network, or from the page's own deadline.
 *
 * ## What leaves the device
 *
 * The file, because FR-200 is the case where it must — and nothing else about it. The form
 * part is named `upload` rather than with the user's file name: the server ignores the name
 * (INV-6), and a name that is never sent cannot end up in a proxy's log. The output name is
 * derived here from the original name, which never left.
 *
 * Or, for HTML to PDF, a web address instead of a file (FR-207): the address alone, as the
 * JSON body the API reads, and the server fetches the page.
 *
 * ## Whose URLs are followed
 *
 * The server answers an upload with the status URL and the download URL. Each is followed
 * only if it is on the API's own origin: the download URL is a credential (FR-230), and a
 * response that named another host — a misconfigured proxy, a tampered answer — would
 * otherwise have the page send the result's token to it.
 *
 * ## Why the fetch is a parameter
 *
 * For the reason `runTool` takes a worker factory: the whole of the lifecycle, including the
 * failures that are hard to stage in a browser — a dropped connection mid-poll, a job that
 * never finishes, an answer in a shape nobody expected — is tested against a plain function.
 */

import { createError, errorFromApiPayload, type ToolError } from '@misterpdf/core';

/** The part of a response this reads. `fetch`'s own `Response` fits it. */
export interface JobResponse {
  readonly status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** The part of `fetch` this uses. */
export type JobFetch = (
  url: string,
  init: {
    readonly method: 'GET' | 'POST';
    readonly body?: FormData | string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly signal: AbortSignal;
  },
) => Promise<JobResponse>;

/** What a job is given: a file, or for an operation that renders one, a web address (FR-207). */
export type ServerJobInput =
  | { readonly kind: 'file'; readonly file: Blob }
  | { readonly kind: 'address'; readonly url: string };

/** Where a job has got to, for the progress the interface shows (UI-04, FR-224). */
export type JobStage =
  | { readonly stage: 'upload' }
  | { readonly stage: 'queued'; readonly position: number }
  /** `pages` while the server reports how many are finished (FR-208's recognition). */
  | { readonly stage: 'convert'; readonly pages?: { readonly done: number; readonly total: number } }
  | { readonly stage: 'download' };

export type JobOutcome =
  | { readonly status: 'completed'; readonly bytes: Uint8Array }
  | { readonly status: 'aborted' }
  | { readonly status: 'failed'; readonly error: ToolError };

export interface ServerJobRequest {
  readonly fetch: JobFetch;
  /** The API's origin, from configuration (INV-4). */
  readonly apiOrigin: string;
  /** The operation, which is the tool's registry id. */
  readonly operation: string;
  readonly input: ServerJobInput;
  readonly pollIntervalMs: number;
  /** How long to wait for the job, queue included, before giving up on it. */
  readonly waitMs: number;
  readonly signal: AbortSignal;
  readonly onStage: (stage: JobStage) => void;
  /** The clock and the pause between polls, for tests. */
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/**
 * A network failure is tolerated this many times in a row while polling.
 *
 * A phone on a train loses its connection for a second at a time (the user profile in SRS
 * Section 2.3), and a job that finished during the gap is still there to collect. Three
 * in a row at the poll interval is a connection that is actually gone.
 */
const TOLERATED_POLL_FAILURES = 3; // config-exempt: a retry count for transient loss, not a tunable limit

/** The form part the file travels in. The API reads this one part and nothing else. */
const FILE_PART = 'file'; // config-exempt: the API's form field name, CI-02
/** The name the part is sent with: never the user's own (INV-6). */
const SENT_NAME = 'upload'; // config-exempt: a fixed placeholder, so no file name leaves the device

const ACCEPTED = 202;
const OK = 200;
const PENDING = 409;

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

class Stop {
  constructor(readonly outcome: JobOutcome) {}
}

const failed = (error: ToolError): Stop => new Stop({ status: 'failed', error });
const INTERNAL = createError('Internal', {});

/** Is this value a URL on the API's own origin? */
function onOrigin(value: unknown, origin: string): value is string {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value).origin === origin;
  } catch {
    return false;
  }
}

/** The server's refusal, read from a response body that should carry one. */
async function refusalOf(response: JobResponse): Promise<ToolError> {
  try {
    const body = (await response.json()) as { readonly error?: unknown } | null;
    return errorFromApiPayload(body?.error);
  } catch {
    return INTERNAL;
  }
}

async function bodyOf(response: JobResponse): Promise<Readonly<Record<string, unknown>> | undefined> {
  try {
    const body = await response.json();
    return typeof body === 'object' && body !== null ? (body as Readonly<Record<string, unknown>>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A running job's page count, from a status answer, if it carries one that can be true: whole
 * numbers, at least one page, no more finished than there are. Anything else is read as no
 * count, and the stage shows without one.
 */
function pagesOf(progress: unknown): { readonly done: number; readonly total: number } | undefined {
  if (typeof progress !== 'object' || progress === null) return undefined;
  const { unit, done, total } = progress as { readonly unit?: unknown; readonly done?: unknown; readonly total?: unknown };
  if (unit !== 'page' || typeof done !== 'number' || typeof total !== 'number') return undefined;
  if (!Number.isSafeInteger(done) || !Number.isSafeInteger(total) || total < 1 || done < 0 || done > total) return undefined;
  return { done, total };
}

/** The request body an input travels in: a one-part form for a file, JSON for an address. */
function submission(input: ServerJobInput): {
  readonly method: 'POST';
  readonly body: FormData | string;
  readonly headers?: Readonly<Record<string, string>>;
} {
  if (input.kind === 'address') {
    return { method: 'POST', body: JSON.stringify({ url: input.url }), headers: { 'content-type': 'application/json' } };
  }
  const form = new FormData();
  form.append(FILE_PART, input.file, SENT_NAME);
  return { method: 'POST', body: form };
}

/** Run one job to its end. Never throws. */
export async function runServerJob(request: ServerJobRequest): Promise<JobOutcome> {
  const now = request.now ?? Date.now;
  const sleep = request.sleep ?? defaultSleep;
  const { signal } = request;
  const started = now();

  const aborted = (): boolean => signal.aborted;

  /** A request that fails only by being aborted or by the network, each said as such. */
  async function send(
    url: string,
    init: {
      readonly method: 'GET' | 'POST';
      readonly body?: FormData | string;
      readonly headers?: Readonly<Record<string, string>>;
    },
    phase: 'upload' | 'status-poll' | 'download',
  ): Promise<JobResponse> {
    try {
      return await request.fetch(url, { ...init, signal });
    } catch {
      if (aborted()) throw new Stop({ status: 'aborted' });
      throw failed(createError('NetworkFailure', { phase }));
    }
  }

  try {
    // 1. Upload. The answer is the job and the two URLs, or a refusal with its reason.
    request.onStage({ stage: 'upload' });
    const submitted = await send(`${request.apiOrigin}/v1/operations/${request.operation}`, submission(request.input), 'upload');
    if (submitted.status !== ACCEPTED) throw failed(await refusalOf(submitted));
    const answer = await bodyOf(submitted);
    const job = answer?.['job'] as { readonly statusUrl?: unknown } | undefined;
    const statusUrl = job?.statusUrl;
    const downloadUrl = answer?.['downloadUrl'];
    if (!onOrigin(statusUrl, request.apiOrigin) || !onOrigin(downloadUrl, request.apiOrigin)) throw failed(INTERNAL);

    // 2. Wait. Each answer either moves the stage on, ends the job, or is a gap to ride out.
    let misses = 0;
    for (;;) {
      if (aborted()) throw new Stop({ status: 'aborted' });
      if (now() - started > request.waitMs) throw failed(createError('Timeout', { limitMs: request.waitMs }));

      let polled: JobResponse | undefined;
      try {
        polled = await send(statusUrl, { method: 'GET' }, 'status-poll');
      } catch (stop) {
        if (!(stop instanceof Stop) || stop.outcome.status !== 'failed' || ++misses >= TOLERATED_POLL_FAILURES) throw stop;
      }

      if (polled !== undefined) {
        misses = 0;
        if (polled.status !== OK) throw failed(await refusalOf(polled));
        const view = (await bodyOf(polled))?.['job'] as
          | { readonly status?: unknown; readonly position?: unknown; readonly error?: unknown; readonly progress?: unknown }
          | undefined;
        const status = view?.status;
        if (status === 'completed') break;
        if (status === 'failed') throw failed(errorFromApiPayload(view?.error));
        if (status === 'queued') {
          const position = view?.position;
          request.onStage({ stage: 'queued', position: typeof position === 'number' && position >= 0 ? position : 0 });
        } else if (status === 'running') {
          const pages = pagesOf(view?.progress);
          request.onStage(pages === undefined ? { stage: 'convert' } : { stage: 'convert', pages });
        } else {
          // `downloaded` or `expired`: this page did not download it, so the job was swept or
          // its link was used elsewhere. Either way there is nothing left to collect.
          throw failed(INTERNAL);
        }
      }

      await sleep(request.pollIntervalMs, signal);
    }

    // 3. Collect, once (FR-230). The server deletes the output as it is sent (FR-225).
    request.onStage({ stage: 'download' });
    const result = await send(downloadUrl, { method: 'GET' }, 'download');
    if (result.status === PENDING) throw failed(INTERNAL);
    if (result.status !== OK) throw failed(await refusalOf(result));
    try {
      return { status: 'completed', bytes: new Uint8Array(await result.arrayBuffer()) };
    } catch {
      if (aborted()) return { status: 'aborted' };
      return { status: 'failed', error: createError('NetworkFailure', { phase: 'download' }) };
    }
  } catch (stop) {
    if (stop instanceof Stop) return stop.outcome;
    return aborted() ? { status: 'aborted' } : { status: 'failed', error: INTERNAL };
  }
}
