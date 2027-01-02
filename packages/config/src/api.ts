/**
 * The server tier's configuration — INV-4, DC-09, FR-220 to FR-230, SEC-02, SEC-04.
 *
 * A module of its own rather than a field on `config`, because the two tiers are different
 * processes with different environments. `config` is validated eagerly so a deployment
 * missing a variable fails at startup; if the server tier's variables were part of it, the
 * site's build would refuse to run without a job queue configured, and a worker would
 * refuse to start without a canonical origin for the site. Importing this module is what
 * asks for the server tier's variables, and only the server tier's entry points import it.
 *
 * The services and the worker loop never import it either. They are handed the values they
 * use, so that the suites can construct them with a five-second timeout and a private queue
 * without touching the environment — and so that nothing below an entry point can read a
 * limit any other way than the way it was given one.
 *
 * ## Runtime-configurable
 *
 * DC-09 requires the quota to change without a redeployment. Environment variables cannot
 * do that alone: a running process's environment does not change. So the per-IP quota here
 * is the *default*, and an operator setting held in the job store overrides it the next
 * time a request is counted, with no restart (`apps/api/src/main/settings.ts`).
 */

import {
  hostList,
  requiredAbsolutePath,
  requiredChoice,
  requiredChoiceList,
  requiredSocketAddress,
  requiredCount,
  requiredOrigin,
  requiredOriginList,
  requiredPositiveInteger,
  requiredToken,
} from './read.js';

const BYTES_PER_MB = 1_000_000; // config-exempt: unit conversion, not a tunable limit
const MS_PER_SECOND = 1_000; // config-exempt: unit conversion, not a tunable limit
const MS_PER_MINUTE = 60_000; // config-exempt: unit conversion, not a tunable limit

/** The scheme the job store's location is written with. One backend today. */
const QUEUE_SCHEME = 'sqlite:'; // config-exempt: the name of a storage backend, not a host

export interface SandboxConfig {
  /** The container runtime's command-line program: Docker, or a compatible one. */
  readonly runtime: string;
  /** The daemon the program talks to, as a `unix://` socket address. Never read from the client's own settings. */
  readonly endpoint: string;
  /** The image every job runs in. Pinned by the operator, never pulled at job time. */
  readonly image: string;
  readonly memoryBytes: number;
  /** CPU allowance in thousandths of a core, so that half a core is 500 and not 0.5. */
  readonly cpuMillis: number;
  /** The most processes one job may run at once — the bound on a fork bomb. */
  readonly pidsLimit: number;
}

export interface DecompressionConfig {
  /** The most bytes one upload may unpack to, across every archive entry and stream. */
  readonly maxBytes: number;
  /** How many archives deep a document may nest: a document is one, an embedded one two. */
  readonly maxArchiveDepth: number;
  readonly maxArchiveEntries: number;
  /** How deep a PDF's dictionaries and arrays may nest inside one another. */
  readonly maxPdfNesting: number;
}

/**
 * The engine adapters the server tier converts with, and where their programs are. The
 * paths are as the program sees them: inside the engines image, since every engine
 * program runs in a job container (FR-227).
 */
export interface EnginesConfig {
  /** `ENGINE_OFFICE_CONVERSION`. One adapter today; the choice exists so a second is a configuration change (DC-10). */
  readonly officeConversion: 'libreoffice';
  readonly officeBinary: string;
  /** `ENGINE_PDF_STRUCTURE`. */
  readonly pdfStructure: 'qpdf';
  readonly pdfStructureBinary: string;
  /** `ENGINE_OCR`. */
  readonly ocr: 'tesseract';
  readonly ocrBinary: string;
  /** `ENGINE_OCR_LANGUAGES`: what every page is recognised in, English and Urdu at least (FR-208). */
  readonly ocrLanguages: readonly ('english' | 'urdu')[];
  /** `ENGINE_RASTERIZE`: what draws a PDF's pages, for scans the structure engine does not decode. */
  readonly rasterize: 'pdfium';
  readonly rasterizeBinary: string;
  /** `ENGINE_HTML_RENDER`: what renders a web page or pasted markup to PDF (FR-207). */
  readonly htmlRender: 'chromium';
  readonly htmlRenderBinary: string;
  /**
   * `ENGINE_HTML_RENDER_ALLOWED_HOSTS`: the hosts a rendered page may fetch from, by exact
   * name (SEC-06). Empty means none: pasted markup still renders, without anything it names
   * on the web, and no address can be rendered at all.
   */
  readonly htmlRenderAllowedHosts: readonly string[];
  /** The most bytes one render may fetch, pages and everything they name included. */
  readonly htmlRenderMaxFetchBytes: number;
  /** The most requests one render may make. */
  readonly htmlRenderMaxRequests: number;
  /** `ENGINE_LAYOUT`: what reads a page's layout, for PDF to Excel (FR-203) and PDF to Word (FR-201). */
  readonly layout: 'docling';
  readonly layoutBinary: string;
  /**
   * The image the layout engine runs in (`ENGINE_LAYOUT_IMAGE`): a second one, because it is
   * four times the engines image and only these jobs need it. Pinned like `API_SANDBOX_IMAGE`.
   */
  readonly layoutImage: string;
  /** Its CPU allowance, in thousandths of a core: table recognition is what a job's time goes on. */
  readonly layoutCpuMillis: number;
  /** The most pages a document given to PDF to Excel may have, so a job fits its deadline (OI-04). */
  readonly layoutMaxPages: number;
  /**
   * The same for PDF to Word (`ENGINE_LAYOUT_REFLOW_MAX_PAGES`). Its own, because a page of
   * running text costs about a second where a page of tables costs six (OI-04).
   */
  readonly reflowMaxPages: number;
}

/**
 * The analytics service — FR-700 to FR-715, FR-725.
 *
 * Its own store, apart from the job store: different retention, different readers, and a
 * deployment may put it on a different disk.
 */
export interface AnalyticsServiceConfig {
  /** The analytics store's file (`ANALYTICS_STORE_URL`). Never file content (DC-08). */
  readonly storePath: string;
  /** The most events one browser batch may carry. Shared with the web tier's collector. */
  readonly maxBatchEvents: number;
  /** The largest batch body the ingestion route reads, derived from `maxBatchEvents`. */
  readonly maxBodyBytes: number;
  /** How long raw events are kept, in calendar months. FR-725 sets the ceiling at 14. */
  readonly rawRetentionMonths: number;
  /** The one currency revenue and cost are recorded in (FR-712, FR-714). */
  readonly reportingCurrency: (typeof REPORTING_CURRENCIES)[number];
  /**
   * Batches one client may send to the ingestion route a minute. The default; an operator
   * setting in the analytics store overrides it at runtime (DC-09). Counted per process.
   */
  readonly batchesPerClientPerMinute: number;
}

/**
 * The currencies a ledger may be kept in. The same list as `CURRENCY_CODES` in
 * `packages/core`, which this leaf cannot import; the wiring passes this value where core's
 * type is expected, so a code here that core does not know is a compile error there.
 */
const REPORTING_CURRENCIES = ['USD', 'EUR', 'GBP', 'PKR', 'INR', 'AED', 'SAR'] as const;

/**
 * The most bytes one decoded event can take as JSON, with room to spare. The body ceiling
 * is this times the batch size: a batch larger than that is not one a collector sent.
 */
const EVENT_BYTES_CEILING = 512; // config-exempt: derived ceiling for a fixed wire shape, not a tunable

export interface ApiConfig {
  readonly port: number;
  readonly publicOrigin: string;
  /** Ephemeral storage for job files (DC-08). */
  readonly workDir: string;
  /** The job store's file. Holds job records, counters and settings — never file content. */
  readonly queuePath: string;
  readonly maxUploadBytes: number;
  readonly jobTimeoutMs: number;
  /** How long past its timeout a claimed job may stay unfinished before it counts as abandoned. */
  readonly jobLeaseGraceMs: number;
  readonly maxConcurrentJobs: number;
  readonly workerPollMs: number;
  readonly retentionMs: number;
  readonly sweepIntervalMs: number;
  /** FR-228. The default; an operator setting in the store overrides it at runtime. */
  readonly conversionsPerIpPerDay: number;
  /** Proxies in front of the server, so the client address is read from the right hop. */
  readonly trustedProxyHops: number;
  /**
   * The web origins a browser may call the API from (FR-200). The site and the API are
   * different origins, so without these a browser refuses to hand the page the response.
   */
  readonly allowedOrigins: readonly string[];
  readonly sandbox: SandboxConfig;
  readonly engines: EnginesConfig;
  readonly decompression: DecompressionConfig;
  readonly analytics: AnalyticsServiceConfig;
}

/** The window outside which each value is a misconfiguration. Not defaults: there are none. */
const BOUNDS = {
  port: { min: 1, max: 65_535 },
  uploadMb: { min: 1, max: 500 },
  // FR-223 sets the ceiling at 120 seconds; the floor exists so the suites can run one.
  jobTimeoutSeconds: { min: 1, max: 120 },
  leaseGraceSeconds: { min: 1, max: 600 },
  concurrentJobs: { min: 1, max: 64 },
  workerPollMs: { min: 50, max: 60_000 },
  // FR-225 sets the ceiling at 30 minutes, and an organization may only tighten it.
  retentionMinutes: { min: 1, max: 30 },
  sweepSeconds: { min: 1, max: 3_600 },
  quotaPerDay: { min: 1, max: 100_000 },
  proxyHops: { min: 0, max: 8 },
  sandboxMemoryMb: { min: 64, max: 16_384 },
  sandboxCpuMillis: { min: 100, max: 16_000 },
  sandboxPids: { min: 8, max: 4_096 },
  layoutPages: { min: 1, max: 500 },
  renderFetchMb: { min: 1, max: 500 },
  renderRequests: { min: 1, max: 10_000 },
  decompressedMb: { min: 1, max: 4_096 },
  archiveDepth: { min: 1, max: 8 },
  archiveEntries: { min: 1, max: 100_000 },
  pdfNesting: { min: 8, max: 1_000 },
  // The web tier's bound on the same variable: the two must agree for a batch to be accepted.
  batchEvents: { min: 1, max: 200 },
  // FR-725 sets the ceiling at 14 months; below one, a month's report has nothing under it.
  rawRetentionMonths: { min: 1, max: 14 },
  // One a minute is below what a single visitor sends; the ceiling catches a figure typed in
  // batches a second, not a budget.
  analyticsBatchesPerMinute: { min: 1, max: 100_000 },
} as const;

function sqlitePath(name: string): string {
  const location = requiredToken(name);
  if (!location.startsWith(QUEUE_SCHEME)) {
    throw new Error(
      `Environment variable ${name} must name a ${QUEUE_SCHEME} location, such as ${QUEUE_SCHEME}/var/lib/misterpdf/analytics.sqlite. See .env.example.`,
    );
  }
  const file = location.slice(QUEUE_SCHEME.length);
  if (!file.startsWith('/')) {
    throw new Error(`Environment variable ${name} must name an absolute path. See .env.example.`);
  }
  return file;
}

function readAnalyticsConfig(): AnalyticsServiceConfig {
  const maxBatchEvents = requiredPositiveInteger('ANALYTICS_MAX_BATCH_EVENTS', BOUNDS.batchEvents);
  return Object.freeze({
    storePath: sqlitePath('ANALYTICS_STORE_URL'),
    maxBatchEvents,
    maxBodyBytes: maxBatchEvents * EVENT_BYTES_CEILING,
    rawRetentionMonths: requiredPositiveInteger('ANALYTICS_RAW_RETENTION_MONTHS', BOUNDS.rawRetentionMonths),
    reportingCurrency: requiredChoice('ANALYTICS_REPORTING_CURRENCY', REPORTING_CURRENCIES),
    batchesPerClientPerMinute: requiredPositiveInteger(
      'RATE_LIMIT_ANALYTICS_BATCHES_PER_MINUTE',
      BOUNDS.analyticsBatchesPerMinute,
    ),
  });
}

function queuePath(): string {
  const location = requiredToken('QUEUE_URL');
  if (!location.startsWith(QUEUE_SCHEME)) {
    throw new Error(
      `Environment variable QUEUE_URL must name a ${QUEUE_SCHEME} location, such as ${QUEUE_SCHEME}/var/lib/misterpdf/queue.sqlite. See .env.example.`,
    );
  }
  const file = location.slice(QUEUE_SCHEME.length);
  if (!file.startsWith('/')) {
    throw new Error('Environment variable QUEUE_URL must name an absolute path. See .env.example.');
  }
  return file;
}

function readApiConfig(): ApiConfig {
  return Object.freeze({
    port: requiredPositiveInteger('API_PORT', BOUNDS.port),
    publicOrigin: requiredOrigin('API_PUBLIC_ORIGIN'),
    workDir: requiredAbsolutePath('API_WORK_DIR'),
    queuePath: queuePath(),
    maxUploadBytes: requiredPositiveInteger('API_MAX_UPLOAD_MB', BOUNDS.uploadMb) * BYTES_PER_MB,
    jobTimeoutMs:
      requiredPositiveInteger('API_JOB_TIMEOUT_SECONDS', BOUNDS.jobTimeoutSeconds) * MS_PER_SECOND,
    jobLeaseGraceMs:
      requiredPositiveInteger('API_JOB_LEASE_GRACE_SECONDS', BOUNDS.leaseGraceSeconds) *
      MS_PER_SECOND,
    maxConcurrentJobs: requiredPositiveInteger(
      'API_MAX_CONCURRENT_CONVERSIONS',
      BOUNDS.concurrentJobs,
    ),
    workerPollMs: requiredPositiveInteger('API_WORKER_POLL_MS', BOUNDS.workerPollMs),
    retentionMs:
      requiredPositiveInteger('RETENTION_MAX_MINUTES', BOUNDS.retentionMinutes) * MS_PER_MINUTE,
    sweepIntervalMs:
      requiredPositiveInteger('RETENTION_SWEEP_INTERVAL_SECONDS', BOUNDS.sweepSeconds) *
      MS_PER_SECOND,
    conversionsPerIpPerDay: requiredPositiveInteger(
      'RATE_LIMIT_CONVERSIONS_PER_IP_PER_DAY',
      BOUNDS.quotaPerDay,
    ),
    trustedProxyHops: requiredCount('API_TRUSTED_PROXY_HOPS', BOUNDS.proxyHops),
    allowedOrigins: requiredOriginList('API_ALLOWED_ORIGINS'),
    sandbox: Object.freeze({
      runtime: requiredAbsolutePath('API_SANDBOX_RUNTIME'),
      endpoint: requiredSocketAddress('API_SANDBOX_ENDPOINT'),
      image: requiredToken('API_SANDBOX_IMAGE'),
      memoryBytes:
        requiredPositiveInteger('API_SANDBOX_MEMORY_MB', BOUNDS.sandboxMemoryMb) * BYTES_PER_MB,
      cpuMillis: requiredPositiveInteger('API_SANDBOX_CPU_MILLIS', BOUNDS.sandboxCpuMillis),
      pidsLimit: requiredPositiveInteger('API_SANDBOX_PIDS_LIMIT', BOUNDS.sandboxPids),
    }),
    engines: Object.freeze({
      officeConversion: requiredChoice('ENGINE_OFFICE_CONVERSION', ['libreoffice']),
      officeBinary: requiredAbsolutePath('ENGINE_OFFICE_BINARY'),
      pdfStructure: requiredChoice('ENGINE_PDF_STRUCTURE', ['qpdf']),
      pdfStructureBinary: requiredAbsolutePath('ENGINE_PDF_STRUCTURE_BINARY'),
      ocr: requiredChoice('ENGINE_OCR', ['tesseract']),
      ocrBinary: requiredAbsolutePath('ENGINE_OCR_BINARY'),
      ocrLanguages: requiredChoiceList(
        'ENGINE_OCR_LANGUAGES',
        { eng: 'english', urd: 'urdu' },
        ['eng', 'urd'],
      ),
      htmlRender: requiredChoice('ENGINE_HTML_RENDER', ['chromium']),
      htmlRenderBinary: requiredAbsolutePath('ENGINE_HTML_RENDER_BINARY'),
      htmlRenderAllowedHosts: hostList('ENGINE_HTML_RENDER_ALLOWED_HOSTS'),
      htmlRenderMaxFetchBytes:
        requiredPositiveInteger('ENGINE_HTML_RENDER_MAX_FETCH_MB', BOUNDS.renderFetchMb) * BYTES_PER_MB,
      htmlRenderMaxRequests: requiredPositiveInteger('ENGINE_HTML_RENDER_MAX_REQUESTS', BOUNDS.renderRequests),
      rasterize: requiredChoice('ENGINE_RASTERIZE', ['pdfium']),
      rasterizeBinary: requiredAbsolutePath('ENGINE_RASTERIZE_BINARY'),
      layout: requiredChoice('ENGINE_LAYOUT', ['docling']),
      layoutBinary: requiredAbsolutePath('ENGINE_LAYOUT_BINARY'),
      layoutImage: requiredToken('ENGINE_LAYOUT_IMAGE'),
      layoutCpuMillis: requiredPositiveInteger('ENGINE_LAYOUT_CPU_MILLIS', BOUNDS.sandboxCpuMillis),
      layoutMaxPages: requiredPositiveInteger('ENGINE_LAYOUT_MAX_PAGES', BOUNDS.layoutPages),
      reflowMaxPages: requiredPositiveInteger('ENGINE_LAYOUT_REFLOW_MAX_PAGES', BOUNDS.layoutPages),
    }),
    decompression: Object.freeze({
      maxBytes:
        requiredPositiveInteger('API_MAX_DECOMPRESSED_MB', BOUNDS.decompressedMb) * BYTES_PER_MB,
      maxArchiveDepth: requiredPositiveInteger('API_MAX_ARCHIVE_DEPTH', BOUNDS.archiveDepth),
      maxArchiveEntries: requiredPositiveInteger('API_MAX_ARCHIVE_ENTRIES', BOUNDS.archiveEntries),
      maxPdfNesting: requiredPositiveInteger('API_MAX_PDF_NESTING_DEPTH', BOUNDS.pdfNesting),
    }),
    analytics: readAnalyticsConfig(),
  });
}

/** The server tier's configuration, validated when this module is first imported. */
export const apiConfig: ApiConfig = readApiConfig();
