/**
 * The fixed set of failure kinds. Every failure anywhere in MisterPDF — client or
 * server, tool or engine or route — resolves to one of these.
 *
 * The set is closed. Forty-one tools inventing their own error styles is the outcome this
 * exists to prevent, so a tool does not add a kind: if a failure does not fit one of
 * these, that is a conversation about the taxonomy, not a local addition.
 *
 * Every detail shape below is made only of numbers, booleans and enumerated string
 * literals. That is not a stylistic choice — it is the first half of the SEC-11 and
 * FR-720 guarantee. There is no free-form `string` field in this file, so an error has
 * nowhere to put a file name, and no `unknown` field, so it has nowhere to put a buffer.
 */

/** @see ERROR_TAXONOMY for the code and analytics class each kind renders to. */
export type ErrorKind =
  | 'InvalidInput'
  | 'UnsupportedFormat'
  | 'FileTooLarge'
  | 'PasswordRequired'
  | 'PasswordIncorrect'
  | 'CorruptDocument'
  | 'OutOfMemory'
  | 'Timeout'
  | 'RateLimited'
  | 'QuotaExceeded'
  | 'EngineFailure'
  | 'NetworkFailure'
  | 'Unauthorized'
  | 'Internal';

/** Every kind, in taxonomy order. Exhaustiveness is checked against `ErrorKind`. */
export const ERROR_KINDS = [
  'InvalidInput',
  'UnsupportedFormat',
  'FileTooLarge',
  'PasswordRequired',
  'PasswordIncorrect',
  'CorruptDocument',
  'OutOfMemory',
  'Timeout',
  'RateLimited',
  'QuotaExceeded',
  'EngineFailure',
  'NetworkFailure',
  'Unauthorized',
  'Internal',
] as const satisfies readonly ErrorKind[];

/** A detail shape for a kind that carries no further information. */
export type NoDetail = Readonly<Record<string, never>>;

/** Document formats the platform accepts or produces. */
export type FormatId =
  | 'pdf'
  | 'docx'
  | 'doc'
  | 'odt'
  | 'rtf'
  | 'txt'
  | 'xlsx'
  | 'xls'
  | 'ods'
  | 'csv'
  | 'pptx'
  | 'ppt'
  | 'odp'
  | 'jpg'
  | 'png'
  | 'html'
  | 'md'
  | 'zip';

/** What a rejected input was supposed to be. Never the value itself. */
export type InputExpectation =
  | 'page-range'
  | 'page-selection'
  // The set of documents an operation was given, when it is not one the operation can
  // work with — none at all, most concretely. Added for FR-101, where the interface stops
  // a user reaching it but a programmatic caller (FR-601) can, and `invalid_input` is the
  // answer that caller can act on where `internal_error` is not.
  | 'file-selection'
  | 'numeric-value'
  | 'web-address'
  | 'text-value'
  | 'position'
  // The server tier (FR-222, FR-230). A job identifier or a download link that names
  // nothing the system holds — never issued, already used, or past its expiry. One answer
  // for all three, because telling them apart would tell a guesser which links once existed.
  | 'job-identifier'
  | 'download-link'
  // A programmatic request naming an operation the server does not offer (FR-601).
  | 'operation';

/**
 * What about an accepted file's own contents stops a tool working on it.
 *
 * `UnsupportedFormat` on its own says "wrong kind of file", and for a PDF handed to a PDF
 * tool that is a contradiction: the format is right and something inside it is not. The
 * two directions this can take are a feature present in a flavour the tool cannot handle,
 * and a feature the operation requires that the document does not have — so the union
 * names the obstacle rather than the file type, and the renderer gives each value its own
 * sentence instead of filling one sentence with a format name that was never the problem.
 *
 * Enumerated, like every other detail field in this file, so nothing read out of the
 * document can travel with it (SEC-11, FR-720).
 *
 * Values are added when a tool needs one, and each addition owes a catalogue entry: the
 * cause key is a template literal over this union, so a new value is a compile error in
 * `en.ts` until the words exist.
 */
export type DocumentFeature =
  /** FR-119: an XFA form rather than an AcroForm. A different technology, not a variant. */
  | 'xfa-form'
  /** FR-119: no interactive form in the document, so there is nothing to fill in. */
  | 'no-form-fields'
  /**
   * FR-123 to FR-125: no page carries a text layer — a scan or a photograph saved as a PDF — so
   * there is no text to extract. Reported rather than answered with an empty result, because an
   * empty file looks exactly like a tool that lost the text.
   */
  | 'no-text-layer'
  /**
   * SEC-04: the document unpacks to more than the decompression limit — an archive or PDF
   * bomb, or a document too large to process safely once opened. The upload's own size is
   * within the limit, which is why this is not `FileTooLarge`.
   */
  | 'expands-beyond-limit'
  /** SEC-04: archives inside archives, or objects inside objects, past the nesting limit. */
  | 'nesting-too-deep'
  /**
   * SEC-05: an XML part of the document declares a document type. Office and OpenDocument
   * formats never need one, and a declaration is how external entities are smuggled in, so
   * the document is refused before any parser downstream can be asked to resolve one.
   */
  | 'document-type-declaration'
  /**
   * FR-208: no page is a scan — each already has text, or draws more than one picture — so
   * there is nothing to recognise. Reported rather than answered with an unchanged copy,
   * because a copy that looks exactly like the upload reads as a tool that did nothing.
   */
  | 'no-scanned-pages'
  /**
   * FR-208: the scanned pages' pictures are damaged — stored in a format that is read, and not
   * readable. Fax, JBIG2 and JPEG 2000 scans are read by drawing the page, so the format is no
   * longer the obstacle. Distinct from `no-scanned-pages`, because the correction differs: the
   * user can rescan, not choose another document.
   */
  | 'unreadable-scan'
  /**
   * FR-205, OI-04: every page is a scan, so converting it to an office format would deliver
   * pictures of the pages and no text to edit. Refused rather than delivered, because the
   * result looks exactly right and is useless, and the user finds that out only after the
   * download. The correction is OCR PDF (FR-208) first.
   */
  | 'scanned-document'
  /**
   * FR-203: the document has more pages than one table extraction can read inside the job's
   * time limit (OI-04: about 5.6 s a page on two cores). Refused before the engine starts,
   * rather than after two minutes, so the user learns it at once and can split the document.
   */
  | 'too-many-pages'
  /**
   * FR-203: no table was found on any page, so a spreadsheet would be empty. Refused rather
   * than delivered, because an empty workbook looks like a tool that lost the figures.
   */
  | 'no-tables';

/**
 * Where a document failed to parse. Structural only: the stage is about the file's
 * architecture, never its content.
 */
export type CorruptionStage = 'header' | 'cross-reference-table' | 'page-tree' | 'stream';

/** Where an operation ran out of memory (REL-03). */
export type MemoryStage = 'load' | 'process' | 'assemble';

/** Capabilities reached through packages/engines (INV-2). */
export type EngineCapability =
  | 'office-conversion'
  | 'pdf-structure'
  | 'ocr'
  | 'html-render'
  | 'rasterize'
  /** FR-201, FR-203: reading a page's layout — its tables, headings and reading order. */
  | 'layout-analysis'
  /** FR-227, SEC-02: the per-job sandbox every server job runs inside. */
  | 'isolation';

/**
 * Why an adapter refused to start its engine at all.
 *
 * `unsandboxed-outside-container`: Chromium runs with its own sandbox disabled, relying on
 * the job container as the isolation boundary (FR-227, SEC-02), and the adapter could not
 * confirm, from inside the environment it was about to start the browser in, that this
 * was such a container.
 */
export type EngineRefusal = 'unsandboxed-outside-container';

/** What a rate limit was counted against (FR-228, FR-603). */
export type RateLimitScope = 'ip-address' | 'api-key' | 'account';

/** Which allowance was exhausted. FR-715 requires free and paid to be distinguishable. */
export type QuotaScope =
  | 'anonymous-daily'
  | 'free-tier'
  | 'subscription'
  | 'organization'
  | 'api-key';

/** Which leg of a request failed. */
export type NetworkPhase = 'upload' | 'download' | 'status-poll' | 'request';

/** Why a request was refused (FR-300, FR-401, FR-652). */
export type UnauthorizedReason =
  | 'missing-credentials'
  | 'invalid-credentials'
  | 'email-unverified'
  | 'entitlement-required'
  | 'role-forbidden';

/**
 * The detail carried by each kind.
 *
 * Sizes are in bytes and durations in milliseconds, unformatted. Formatting into prose is
 * the renderer's job, because it is language-dependent and this map is not.
 */
export interface ErrorDetail {
  /** What the input was supposed to be. Never what was entered. */
  InvalidInput: { readonly expectation: InputExpectation };

  /**
   * `detected` is `'unknown'` when content inspection could not identify the file.
   *
   * `feature` is present only when the format itself was acceptable and something in the
   * document was not — see `DocumentFeature`. When it is present the renderer uses it and
   * ignores `detected`, because a message naming the format would contradict itself.
   */
  UnsupportedFormat: {
    readonly detected: FormatId | 'unknown';
    readonly accepted: readonly FormatId[];
    readonly feature?: DocumentFeature;
  };

  /** FR-221: the limit is stated to the user, so both figures are needed. */
  FileTooLarge: { readonly limitBytes: number; readonly actualBytes: number };

  /** FR-117: the document is encrypted and no password was supplied. */
  PasswordRequired: NoDetail;

  /**
   * FR-117: the supplied password did not open the document. Carries no attempt count,
   * because the system does not attempt recovery and must not look as though it might.
   */
  PasswordIncorrect: NoDetail;

  CorruptDocument: { readonly stage: CorruptionStage };

  /** HW-02, REL-03. No byte figures: the browser's reported numbers are not reliable. */
  OutOfMemory: { readonly stage: MemoryStage };

  /** FR-223, PR-09. The limit, not the elapsed time, is what the user needs. */
  Timeout: { readonly limitMs: number };

  RateLimited: { readonly scope: RateLimitScope; readonly retryAfterSeconds: number };

  QuotaExceeded: { readonly scope: QuotaScope };

  /**
   * `exitCode` is the engine process's status, which is a number and therefore carries
   * nothing about the document. It is the one piece of reproduction context LOG-03 asks
   * for that can be carried safely.
   */
  EngineFailure: {
    readonly capability: EngineCapability;
    readonly exitCode: number | null;
    /** Present when the adapter refused to start the engine, rather than the engine failing. */
    readonly refusal?: EngineRefusal;
  };

  NetworkFailure: { readonly phase: NetworkPhase };

  Unauthorized: { readonly reason: UnauthorizedReason };

  /**
   * An unexpected failure. Deliberately empty: correlating an incident to its logs
   * happens through the observability layer, which can hold things an error payload
   * cannot. Putting a free-form field here would reopen everything `forbidden.ts` closes.
   */
  Internal: NoDetail;
}

/** The detail type for one kind. */
export type DetailFor<K extends ErrorKind> = ErrorDetail[K];
