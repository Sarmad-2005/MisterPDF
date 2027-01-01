/**
 * Taking files in — UI-02, FR-220, FR-221, HW-02.
 *
 * Separated from the component so that the whole of intake's judgement can be tested
 * without a browser: what is accepted, what is refused, with which kind, and — the part
 * that is easy to get wrong and impossible to see — in what order the checks run.
 *
 * ## The order is the design
 *
 * Four passes, cheapest first, and each one is cheap for a reason.
 *
 *   1. **Size**, from `File.size`, which costs nothing. An oversized file is refused before
 *      a byte is read, which matters most exactly when the file is too large to read:
 *      loading 600MB to discover it exceeds a 50MB limit is how a tab gets killed by the
 *      check meant to protect it.
 *   2. **Format**, from the first kilobyte only. A photograph dragged onto a PDF tool is
 *      refused having read 1KB of it rather than 8MB.
 *   3. **The count**, against the maximum the route's registry entry declares (D-6). Free,
 *      and it is what stops a drop of five files on a single-document route being silently
 *      reduced to the first one.
 *   4. **The running total**, from sizes alone, so that the set is refused before anything
 *      is loaded. A file refused at step 2 does not count toward either set-level check: a
 *      wrong file should not consume a slot, or push a right one over the limit.
 *   5. **The bytes**, read only for what survived.
 *
 * Reversing any two of those turns a guard into the thing it was guarding against.
 *
 * ## Why the bytes are not read here
 *
 * Intake establishes that a file *can* be used and hands back the file, not its contents.
 * Reading waits until a run starts, for two reasons that both come from the bridge.
 *
 * Documents are *transferred* to the worker rather than cloned, because PR-12 allows no
 * main-thread block over 50ms and cloning 50MB costs 50MB of copying. Transferring detaches
 * the sender's buffers: after a run starts, a `Uint8Array` the main thread was holding is
 * empty. If intake had read the bytes into the selection, then a merge that failed — a
 * damaged file, a timeout — would leave the user looking at a selection whose contents had
 * silently evaporated, and they would have to find and drop every file again.
 *
 * It is also the smaller heap. HW-02 budgets 512MB on a mid-range phone; holding every
 * document from the moment it is dropped until the user presses start spends that budget on
 * waiting. Read at the start of a run, the bytes exist on the main thread for as long as it
 * takes to hand them over.
 *
 * ## Partial acceptance
 *
 * A drop of five files where one is a photograph accepts four and reports one rejection. The
 * alternative — refusing the set — makes the user find the bad file themselves and drop the
 * other four again. Each rejection carries its file name for display, and the `ToolError`
 * beside it carries none (SEC-11): the name is shown next to the message, never inside it.
 */

import {
  asFileName,
  createError,
  isToolError,
  type FileName,
  type FormatId,
  type MaximumDocuments,
  type ToolError,
} from '@misterpdf/core';

import { SNIFF_BYTES, sniffFormat } from './sniff.js';
import {
  checkFileSize,
  checkFormat,
  checkSelectionCount,
  checkTotalSize,
  type IntakeLimits,
} from './validate.js';

/** A file that was not accepted, and why. */
export interface Rejection {
  /** For display beside the message. Never inside it. */
  readonly name: string;
  readonly error: ToolError;
}

/**
 * A file intake will use, with what it established about it.
 *
 * The file itself rather than its contents. `format` was established by inspection, so the
 * tool it eventually reaches may trust it without re-sniffing (FR-220), and `sizeBytes` is
 * what the combined limit is measured against without reading anything.
 */
export interface AcceptedFile {
  readonly file: ReadableFile;
  readonly name: FileName;
  readonly format: FormatId;
  readonly sizeBytes: number;
}

export interface IntakeOutcome {
  readonly accepted: readonly AcceptedFile[];
  readonly rejected: readonly Rejection[];
}

export interface IntakeOptions {
  readonly acceptedFormats: readonly FormatId[];
  readonly limits: IntakeLimits;
  /** Bytes already in the selection, which the total is measured against. */
  readonly selectedBytes: number;
  /**
   * The most documents the route accepts, from its registry entry (D-6, INV-5).
   *
   * Required rather than defaulted to unbounded: a route that forgot to say would accept
   * anything, which is the failure this closes rather than a sensible default.
   */
  readonly maximumDocuments: MaximumDocuments;
  /**
   * Documents already in the selection, which the count is measured against.
   *
   * The caller's judgement, exactly like `selectedBytes`: a single-document route passes zero
   * because a new drop replaces what was there rather than joining it, and passing the real
   * count would refuse the replacement.
   */
  readonly selectedCount: number;
}

/**
 * The minimum a file has to look like for intake to use it.
 *
 * Structural rather than the DOM's `File`, which costs nothing and lets the whole of this be
 * tested against a plain object — the same reason `packages/core` describes a worker port
 * structurally instead of naming `Worker`.
 */
export interface ReadableFile {
  readonly name: string;
  readonly size: number;
  slice(start: number, end: number): { arrayBuffer: () => Promise<ArrayBuffer> };
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Accept what can be accepted, and say why about the rest. */
export async function acceptFiles(
  files: readonly ReadableFile[],
  options: IntakeOptions,
): Promise<IntakeOutcome> {
  const outcome = await admit(files, options, (detected) => {
    const wrongFormat = checkFormat(detected, options.acceptedFormats);
    if (wrongFormat !== undefined) return wrongFormat;
    // `checkFormat` has refused `'unknown'` and anything outside the accepted set, so what
    // is left is a `FormatId` the route accepts. Narrowed by the check rather than asserted,
    // which is why this reads as a redundant guard and is not one: `detected` is still
    // `FormatId | 'unknown'` to the compiler.
    return detected === 'unknown' ? createError('Internal', {}) : { format: detected };
  });
  return {
    rejected: outcome.rejected,
    accepted: outcome.accepted.map(({ file, name, sizeBytes, admitted }) => ({
      file,
      name,
      // The format established by inspection, not the first one the route accepts — the
      // same answer for a tool that takes one format and the wrong one for every tool that
      // takes several.
      format: admitted.format,
      sizeBytes,
    })),
  };
}

/**
 * A file a server-tier route will upload — FR-200, FR-220.
 *
 * No `format`, and that is the difference from `AcceptedFile` rather than an omission. The
 * browser cannot tell a Word document from a spreadsheet without reading a ZIP archive's
 * directory or a compound file's streams (`sniff.ts` says why it does not), and the server
 * does exactly that before the job is queued. So the browser refuses only what it can see
 * is wrong, and the verdict on the rest is the server's, returned as the same
 * `UnsupportedFormat` a wrong drop produces here.
 *
 * Generic over the file, because the upload needs the platform's own `File` to put in a form
 * body while the checks need nothing but `ReadableFile`.
 */
export interface UploadFile<F extends ReadableFile = ReadableFile> {
  readonly file: F;
  readonly name: FileName;
  readonly sizeBytes: number;
}

export interface UploadOutcome<F extends ReadableFile = ReadableFile> {
  readonly accepted: readonly UploadFile<F>[];
  readonly rejected: readonly Rejection[];
}

/**
 * Accept files to upload, by the same checks in the same order, except the format.
 *
 * A file the sniffer recognises as a format the route does not take — a PDF dropped on Word
 * to PDF, a photograph — is refused here, at the cost of a kilobyte and before a byte is
 * sent. A file it cannot place is passed to the server, which can.
 */
export async function acceptForUpload<F extends ReadableFile>(
  files: readonly F[],
  options: IntakeOptions,
): Promise<UploadOutcome<F>> {
  const outcome = await admit(files, options, (detected) =>
    detected === 'unknown' || options.acceptedFormats.includes(detected)
      ? {}
      : createError('UnsupportedFormat', { detected, accepted: options.acceptedFormats }),
  );
  return {
    rejected: outcome.rejected,
    accepted: outcome.accepted.map(({ file, name, sizeBytes }) => ({ file, name, sizeBytes })),
  };
}

interface Admitted<F, A> {
  readonly file: F;
  readonly name: FileName;
  readonly sizeBytes: number;
  readonly admitted: A;
}

/**
 * The four passes, with the format judged by the caller. See the file header for the order.
 *
 * One loop for both kinds of intake, because the order is the design and two copies of it is
 * two chances for one of them to read a file before checking its size.
 */
async function admit<F extends ReadableFile, A extends object>(
  files: readonly F[],
  options: IntakeOptions,
  judge: (detected: FormatId | 'unknown') => A | ToolError,
): Promise<{ readonly accepted: readonly Admitted<F, A>[]; readonly rejected: readonly Rejection[] }> {
  const accepted: Admitted<F, A>[] = [];
  const rejected: Rejection[] = [];
  let runningBytes = options.selectedBytes;
  let runningCount = options.selectedCount;

  for (const file of files) {
    const tooLarge = checkFileSize(file.size, options.limits);
    if (tooLarge !== undefined) {
      rejected.push({ name: file.name, error: tooLarge });
      continue;
    }

    const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
    const verdict = judge(sniffFormat(head));
    if (isToolError(verdict)) {
      rejected.push({ name: file.name, error: verdict });
      continue;
    }

    // The set-level checks, after the per-file ones and for the same reason the total is:
    // a file refused for its format must not consume a slot a usable file needed. Counting
    // comes before measuring because it is the more actionable refusal where both apply —
    // "one file at a time" tells someone what to do; "too large as a set" does not, on a
    // route that was only ever going to take one of them.
    const tooMany = checkSelectionCount(runningCount + 1, options.maximumDocuments);
    if (tooMany !== undefined) {
      rejected.push({ name: file.name, error: tooMany });
      continue;
    }

    const overTotal = checkTotalSize(runningBytes + file.size, options.limits);
    if (overTotal !== undefined) {
      rejected.push({ name: file.name, error: overTotal });
      continue;
    }

    runningBytes += file.size;
    runningCount += 1;
    accepted.push({ file, name: asFileName(file.name), sizeBytes: file.size, admitted: verdict });
  }

  return { accepted, rejected };
}
