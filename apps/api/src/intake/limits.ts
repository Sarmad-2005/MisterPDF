/**
 * What upload inspection enforces — SEC-04.
 *
 * Handed in, never read: the values come from `packages/config` by way of an entry point,
 * and the suites construct small ones.
 */

export interface DecompressionLimits {
  /** Bytes one upload may unpack to, across every archive entry and every PDF stream. */
  readonly maxBytes: number;
  /** Archives deep: the document itself is 1. */
  readonly maxArchiveDepth: number;
  readonly maxArchiveEntries: number;
  /** How deep a PDF's dictionaries and arrays may nest. */
  readonly maxPdfNesting: number;
}

/**
 * What is left of the decompression allowance. One per upload, shared by every archive
 * level and every stream in it, so a bomb cannot spread itself across many small parts.
 */
export class Budget {
  private used = 0;

  constructor(private readonly limit: number) {}

  /** Count `bytes` against the allowance. False once it is exceeded. */
  spend(bytes: number): boolean {
    this.used += bytes;
    return this.used <= this.limit;
  }

  get remaining(): number {
    return Math.max(0, this.limit - this.used);
  }
}
