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
 *   3. **The running total**, from sizes alone, so that the set is refused before anything
 *      is loaded. A file refused at step 2 does not count toward it: a wrong file should not
 *      push a right one over the limit.
 *   4. **The bytes**, read only for what survived.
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

import { asFileName, type FileName, type FormatId, type ToolError } from '@misterpdf/core';

import { SNIFF_BYTES, sniffFormat } from './sniff.js';
import { checkFileSize, checkFormat, checkTotalSize, type IntakeLimits } from './validate.js';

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
  const accepted: AcceptedFile[] = [];
  const rejected: Rejection[] = [];
  let runningBytes = options.selectedBytes;

  for (const file of files) {
    const tooLarge = checkFileSize(file.size, options.limits);
    if (tooLarge !== undefined) {
      rejected.push({ name: file.name, error: tooLarge });
      continue;
    }

    const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
    const detected = sniffFormat(head);
    const wrongFormat = checkFormat(detected, options.acceptedFormats);
    if (wrongFormat !== undefined) {
      rejected.push({ name: file.name, error: wrongFormat });
      continue;
    }
    // `checkFormat` has refused `'unknown'` and anything outside the accepted set, so what
    // is left is a `FormatId` the route accepts. Narrowed by the check rather than asserted,
    // which is why this reads as a redundant guard and is not one: `detected` is still
    // `FormatId | 'unknown'` to the compiler.
    if (detected === 'unknown') continue;

    const overTotal = checkTotalSize(runningBytes + file.size, options.limits);
    if (overTotal !== undefined) {
      rejected.push({ name: file.name, error: overTotal });
      continue;
    }

    runningBytes += file.size;
    accepted.push({
      file,
      name: asFileName(file.name),
      // The format established by inspection, not the first one the route accepts — the
      // same answer for a tool that takes one format and the wrong one for every tool that
      // takes several.
      format: detected,
      sizeBytes: file.size,
    });
  }

  return { accepted, rejected };
}
