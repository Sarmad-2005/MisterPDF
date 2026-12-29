/**
 * Inflating a compressed run of bytes without trusting what it claims to unpack to — SEC-04.
 *
 * A declared size is the attacker's number. The only bound that holds is counting the bytes
 * as they come out and stopping when the allowance is spent, so this streams the input
 * through zlib and never holds more of the output than the caller asked to keep.
 */

import { createInflate, createInflateRaw } from 'node:zlib';

import type { Budget } from './limits.js';

export interface InflateRequest {
  /** Raw deflate (ZIP entries) or zlib-wrapped (PDF `FlateDecode`). */
  readonly raw: boolean;
  readonly budget: Budget;
  /** Called with each piece of output, for scanners that read it as it arrives. */
  readonly onChunk?: (chunk: Buffer) => void;
  /** Whether to keep the whole output, given its first bytes. Decided once, on the first chunk. */
  readonly keep?: (head: Buffer) => boolean;
}

export type InflateResult =
  | { readonly status: 'complete'; readonly kept: Buffer | undefined }
  /** The allowance ran out before the data did. */
  | { readonly status: 'over-budget' }
  /** The data was not valid compressed data. What came out before that was counted. */
  | { readonly status: 'malformed'; readonly kept: Buffer | undefined };

const INPUT_SLICE_BYTES = 64 * 1024; // config-exempt: how much input is fed to zlib at a time

export function inflateBounded(input: Uint8Array, request: InflateRequest): Promise<InflateResult> {
  return new Promise((resolve) => {
    const inflater = request.raw ? createInflateRaw() : createInflate();
    const kept: Buffer[] = [];
    let keeping: boolean | undefined;
    let settled = false;
    const settle = (result: InflateResult): void => {
      if (settled) return;
      settled = true;
      inflater.removeAllListeners('data');
      inflater.destroy();
      resolve(result);
    };
    const keptOutput = (): Buffer | undefined => (keeping === true ? Buffer.concat(kept) : undefined);

    inflater.on('data', (chunk: Buffer) => {
      if (!request.budget.spend(chunk.length)) {
        settle({ status: 'over-budget' });
        return;
      }
      keeping ??= request.keep?.(chunk) ?? false;
      if (keeping) kept.push(chunk);
      request.onChunk?.(chunk);
    });
    inflater.on('error', () => settle({ status: 'malformed', kept: keptOutput() }));
    inflater.on('end', () => settle({ status: 'complete', kept: keptOutput() }));

    // Fed in slices with backpressure honoured, so a 25MB input of zeros is not handed to
    // zlib in one write that it would expand in one go.
    let offset = 0;
    const feed = (): void => {
      while (!settled && offset < input.length) {
        const slice = input.subarray(offset, offset + INPUT_SLICE_BYTES);
        offset += slice.length;
        if (!inflater.write(slice)) {
          inflater.once('drain', feed);
          return;
        }
      }
      if (!settled && offset >= input.length) inflater.end();
    };
    feed();
  });
}
