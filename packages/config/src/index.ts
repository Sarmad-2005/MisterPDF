/**
 * The one typed, validated configuration object — INV-4, DC-09.
 *
 * Built once, at module load, and frozen. Every limit, origin and deadline the system
 * obeys is read here and nowhere else, so that changing one is an operations task rather
 * than a code change, and so that a plausible-looking number can never be written inline
 * in a package that happens to need it.
 *
 * ## Why it is built eagerly
 *
 * Validation runs when this module is first imported, which means a deployment missing a
 * variable fails at startup rather than when a user first touches the code path that
 * reads it. That is the whole value: the alternative is a site that builds, deploys,
 * serves, and then times out every merge because one variable was a typo.
 *
 * ## What is here, and what is not
 *
 * Only the variables something currently reads. `.env.example` is the full register of
 * what the system will read — it is deliberately ahead of this file — and a section is
 * added here when the code that needs it arrives. A validator for a variable nobody reads
 * is a validator nobody has tested.
 *
 * ## The web tier is build-time, and this is a real limitation
 *
 * `.env.example` marks the client deadlines RUNTIME. For the server tier that is exactly
 * true. For the web tier it cannot be: DC-01 requires tool routes to be pre-rendered
 * documents, complete before any script runs, so a number the browser obeys is baked into
 * the document when it is built. Changing `WEB_TOOL_RUN_TIMEOUT_MS` therefore needs a
 * rebuild, not a restart.
 *
 * That is a consequence of DC-01 rather than a shortcut around DC-09, and it is worth
 * stating plainly instead of implying otherwise: DC-09 names rate limits, quotas, model
 * selection and retention periods, all of which are server-side and all of which stay
 * genuinely runtime-configurable. The client deadlines are not in that list.
 */

import { hostList, optionalOrigin, requiredOrigin, requiredPositiveInteger, timeZonePrefixList } from './read.js';

/** Bytes in a megabyte, as the file-size limits are expressed. Decimal, matching how a
 * user reads "25MB" and how FR-221 and HW-02 are written. */
const BYTES_PER_MB = 1_000_000; // config-exempt: unit conversion, not a tunable limit

/**
 * What the worker bridge waits for, in milliseconds.
 *
 * The property names match `ToolRunDeadlines` in `packages/core` on purpose, so that
 * `apps/web` passes this object straight into `runToolInWorker` with no adapter in
 * between. They are not the *same* type, because `packages/config` imports no internal
 * package — it is a leaf, which is what lets everything else depend on it. Structural
 * typing is doing the work, and a drift between the two is a compile error at the one
 * call site in `apps/web`.
 */
export interface ToolRunDeadlineConfig {
  readonly startupMs: number;
  readonly runMs: number;
  readonly abortGraceMs: number;
}

/** The limits file intake enforces before anything is handed to a tool. */
export interface IntakeLimitConfig {
  /**
   * The largest single file accepted for client-side processing.
   *
   * HW-02 budgets 512MB of browser heap for files up to 50MB. Rejecting at intake is what
   * turns an out-of-memory crash on a mid-range phone into a message that states the
   * limit (UI-10, REL-03).
   */
  readonly maxFileBytes: number;
  /**
   * The largest combined selection accepted.
   *
   * Separate from the per-file limit because they catch different mistakes: one oversized
   * file is rejected the moment it is dropped, while thirty acceptable ones that together
   * exceed what the device can hold are rejected as a set. PR-06 budgets a merge of ten
   * files totalling 50MB, and OI-03 measured that at 111MB of live heap, so the combined
   * figure is the one the measurement actually speaks to.
   */
  readonly maxTotalBytes: number;
}

/**
 * Limits on what a client tool may produce, as opposed to what it may be given.
 *
 * Intake bounds the input; nothing bounded the output until a tool had one worth
 * bounding. Split PDF does: an interval of 1 over a 4,000-page document asks for 4,000
 * documents, every one of which has to be built and held before any can be saved, and the
 * device the performance budgets are measured on does not survive it (HW-02, REL-03).
 *
 * Refusing at the point the options are validated is what turns that into a message
 * stating the limit rather than a tab the browser kills, which is the same argument
 * `maxFileBytes` makes about intake.
 */
export interface OutputLimitConfig {
  /** The most documents one client-side run may produce. */
  readonly maxDocuments: number;
  /**
   * The most bytes one client-side run may produce, across all of its documents.
   *
   * A count of documents is the wrong bound for FR-112 and FR-113, which is why there are now
   * two. Rasterising 200 pages is 200 documents either way; whether it fits depends entirely
   * on the resolution, and 200 pages at 300 DPI is several hundred megabytes of PNG against
   * HW-02's 512MB of heap. The raster tools project the total before rendering a page and
   * refuse what cannot fit, and they check the real total again as pages arrive — a
   * projection from a page count and a resolution cannot know whether the pages are text or
   * photographs.
   *
   * Reaches a tool as an option the mount assembles, like every other limit a tool enforces
   * (D-17), because `packages/tools-client` is forbidden from reading configuration and
   * DC-09 requires the figure to change without a redeployment.
   */
  readonly maxOutputBytes: number;
}

/**
 * How the page grid is drawn — FR-103 to FR-106, PR-12, HW-02.
 *
 * Four tools show the user their pages before asking which ones they mean, and how large a
 * thumbnail is drawn is the single biggest cost in doing so: every page is rasterised, and the
 * work and the memory both scale with the square of the edge. The right number is a property
 * of the device rather than of the product — a 180px thumbnail that is comfortable on a
 * desktop is most of a phone's screen — which is exactly what DC-09 means by runtime
 * configurable.
 */
export interface PageGridConfig {
  /**
   * The longest edge of one page thumbnail, in CSS pixels.
   *
   * A budget rather than a size: the longer edge of a page reaches this, whichever edge that
   * is, so a landscape page and a portrait page come back at comparable visual weight.
   */
  readonly thumbnailEdgePx: number;
}

/**
 * How a server-tier route talks to the API — FR-200, FR-221, FR-222.
 *
 * Read at build time like the rest of `WebConfig`, and handed to the island as props; the
 * browser never reads the environment (INV-4).
 */
export interface ServerJobConfig {
  /** Where the API is, for uploads, status and downloads. A different origin from the site. */
  readonly apiOrigin: string;
  /**
   * The largest file the route lets the user upload.
   *
   * The server enforces its own cap (FR-221) and this is not a substitute for it: it is what
   * lets intake refuse a 40MB file at the drop, rather than after the user has waited for it
   * to upload. It should equal `API_MAX_UPLOAD_MB`, and a larger figure here only moves the
   * refusal to the server.
   */
  readonly maxUploadBytes: number;
  /** How often the route asks whether the job has finished (FR-222). */
  readonly pollIntervalMs: number;
  /**
   * How long the route waits for a job before giving up on it.
   *
   * Covers the queue as well as the conversion, so it is longer than the server's 120-second
   * job limit (FR-223) by as much waiting as the operator is prepared to ask of a visitor.
   */
  readonly waitMs: number;
  /**
   * The hosts HTML to PDF may render an address from (FR-207, SEC-06), so the route offers
   * an address only where the API would take one, and names which sites it can render.
   * Set it equal to `ENGINE_HTML_RENDER_ALLOWED_HOSTS`. Not a guard: the API refuses every
   * address its own list does not allow, whatever this says, and a wider list here only
   * moves the refusal to the server.
   */
  readonly renderAllowedHosts: readonly string[];
}

/**
 * How the browser collects analytics — FR-700 to FR-707, FR-721, FR-723.
 *
 * Handed to every page in the pre-rendered document, like the rest of `WebConfig`. Nothing
 * here is a secret: the browser is told where to send measurements, and anybody can read
 * that off the page.
 */
export interface AnalyticsCollectionConfig {
  /**
   * The API origin batches are sent to (`WEB_ANALYTICS_ORIGIN`). `undefined` turns
   * collection off entirely: no script measures anything and no consent question is asked,
   * which is the right default for a product whose claim is that nothing leaves the device.
   */
  readonly origin: string | undefined;
  /** The most events one batch carries (`ANALYTICS_MAX_BATCH_EVENTS`). The API refuses more. */
  readonly maxBatchEvents: number;
  /** How long an event waits for others before its batch is sent anyway. */
  readonly flushIntervalMs: number;
  /**
   * Where consent is required before anything beyond the essential run counts is collected
   * (FR-723): IANA time-zone prefixes, or `*` for everywhere.
   */
  readonly consentTimeZones: readonly string[];
}

/** Configuration the browser tier obeys. */
export interface WebConfig {
  /** Origin used to build canonical URLs and structured data (FR-503). */
  readonly publicOrigin: string;
  readonly deadlines: ToolRunDeadlineConfig;
  readonly intake: IntakeLimitConfig;
  readonly output: OutputLimitConfig;
  readonly pageGrid: PageGridConfig;
  readonly server: ServerJobConfig;
  readonly analytics: AnalyticsCollectionConfig;
}

export interface Config {
  readonly web: WebConfig;
}

/**
 * Bounds on each limit.
 *
 * Held here rather than inline at the call so that the range a variable may hold is
 * readable in one place beside the variable it bounds. The numbers are not defaults —
 * there are none — they are the window outside which a value is a misconfiguration.
 */
const BOUNDS = {
  startupMs: { min: 1_000, max: 60_000 },
  runMs: { min: 5_000, max: 900_000 },
  abortGraceMs: { min: 250, max: 30_000 },
  fileMb: { min: 1, max: 500 },
  totalMb: { min: 1, max: 1_000 },
  // One output is a tool that cannot split; the ceiling is where a mid-range phone stops
  // being able to hold the set at all, not a round number.
  maxDocuments: { min: 1, max: 5_000 },
  // The floor is one page of PNG at a readable resolution; the ceiling is well past what any
  // mid-range phone holds, and exists to catch a misconfigured figure rather than to express
  // a budget (HW-02).
  outputMb: { min: 1, max: 2_048 },
  // Below about 80px a page is a grey rectangle and the grid stops being a way to recognise
  // anything; above about 400px a 500-page document is more rasterised pixels than a
  // mid-range phone has memory for (HW-02).
  thumbnailEdgePx: { min: 80, max: 400 },
  // FR-221's 25MB is the anonymous cap; the ceiling leaves room for the account tiers.
  uploadMb: { min: 1, max: 500 },
  // Faster than a quarter second is load on the API for no visible gain; slower than ten
  // seconds is a finished conversion the visitor sits looking at.
  pollMs: { min: 250, max: 10_000 },
  // At least the server's own job limit (FR-223), at most what anybody will wait on a page.
  jobWaitMs: { min: 120_000, max: 1_800_000 },
  // One event a batch is a request per event; past a few hundred, a batch outgrows what a
  // `keepalive` request may carry (64KB), and a page closing mid-visit loses it.
  batchEvents: { min: 1, max: 200 },
  // Under a second is a request per run; over a minute is most visits ending before a send.
  flushMs: { min: 1_000, max: 60_000 },
} as const;

function readWebConfig(): WebConfig {
  const maxFileMb = requiredPositiveInteger('WEB_CLIENT_MAX_FILE_MB', BOUNDS.fileMb);
  const maxTotalMb = requiredPositiveInteger('WEB_CLIENT_MAX_TOTAL_MB', BOUNDS.totalMb);

  if (maxTotalMb < maxFileMb) {
    throw new Error(
      'Environment variable WEB_CLIENT_MAX_TOTAL_MB must be at least WEB_CLIENT_MAX_FILE_MB: a single accepted file cannot exceed the accepted total. See .env.example.',
    );
  }

  return Object.freeze({
    publicOrigin: requiredOrigin('MISTERPDF_PUBLIC_ORIGIN'),
    deadlines: Object.freeze({
      startupMs: requiredPositiveInteger('WEB_WORKER_STARTUP_TIMEOUT_MS', BOUNDS.startupMs),
      runMs: requiredPositiveInteger('WEB_TOOL_RUN_TIMEOUT_MS', BOUNDS.runMs),
      abortGraceMs: requiredPositiveInteger('WEB_TOOL_ABORT_GRACE_MS', BOUNDS.abortGraceMs),
    }),
    intake: Object.freeze({
      maxFileBytes: maxFileMb * BYTES_PER_MB,
      maxTotalBytes: maxTotalMb * BYTES_PER_MB,
    }),
    output: Object.freeze({
      maxDocuments: requiredPositiveInteger('WEB_CLIENT_MAX_OUTPUT_DOCUMENTS', BOUNDS.maxDocuments),
      maxOutputBytes:
        requiredPositiveInteger('WEB_CLIENT_MAX_OUTPUT_MB', BOUNDS.outputMb) * BYTES_PER_MB,
    }),
    pageGrid: Object.freeze({
      thumbnailEdgePx: requiredPositiveInteger(
        'WEB_PAGE_THUMBNAIL_EDGE_PX',
        BOUNDS.thumbnailEdgePx,
      ),
    }),
    server: Object.freeze({
      apiOrigin: requiredOrigin('WEB_API_ORIGIN'),
      maxUploadBytes: requiredPositiveInteger('WEB_SERVER_MAX_UPLOAD_MB', BOUNDS.uploadMb) * BYTES_PER_MB,
      pollIntervalMs: requiredPositiveInteger('WEB_JOB_POLL_INTERVAL_MS', BOUNDS.pollMs),
      waitMs: requiredPositiveInteger('WEB_JOB_WAIT_TIMEOUT_MS', BOUNDS.jobWaitMs),
      renderAllowedHosts: hostList('WEB_HTML_RENDER_ALLOWED_HOSTS'),
    }),
    analytics: Object.freeze({
      origin: optionalOrigin('WEB_ANALYTICS_ORIGIN'),
      maxBatchEvents: requiredPositiveInteger('ANALYTICS_MAX_BATCH_EVENTS', BOUNDS.batchEvents),
      flushIntervalMs: requiredPositiveInteger('WEB_ANALYTICS_FLUSH_INTERVAL_MS', BOUNDS.flushMs),
      consentTimeZones: timeZonePrefixList('WEB_ANALYTICS_CONSENT_TIMEZONES'),
    }),
  });
}

/** The configuration. */
export const config: Config = Object.freeze({ web: readWebConfig() });
