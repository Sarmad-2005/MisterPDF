/**
 * What the routes need from the job service, and nothing more — INV-3.
 *
 * Declared here rather than imported, so that a route's import graph ends at this file:
 * the service reaches the engines (it must — services call engines), and a route that
 * imported the service would reach them too, which the `inv-3-routes-do-not-call-engines`
 * graph rule refuses on reachability rather than on intent. The entry point hands the real
 * service in, and the compiler checks there that it fits.
 */

import type { FormatId, ToolError } from '@misterpdf/core';

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ToolError };

export interface JobView {
  readonly id: string;
  readonly status: 'queued' | 'running' | 'completed' | 'downloaded' | 'failed' | 'expired';
  readonly position?: number;
  readonly error?: ToolError;
  /**
   * How far a running job has got, where its work is page by page (FR-208): pages finished
   * and pages in all. Counts only, so it says nothing about the document but its length.
   */
  readonly progress?: { readonly unit: 'page'; readonly done: number; readonly total: number };
}

export interface JobsPort {
  /** A file, or for an operation that renders one, a web address (FR-207). */
  submit(
    request:
      | {
          readonly operation: string;
          readonly client: string;
          readonly content: AsyncIterable<Uint8Array>;
          readonly declaredBytes?: number;
          readonly address?: never;
        }
      | { readonly operation: string; readonly client: string; readonly address: string; readonly content?: never },
  ): Promise<Result<{ readonly job: JobView; readonly downloadToken: string }>>;

  status(id: string): Result<JobView>;

  openDownload(token: string): Promise<
    Result<
      | {
          readonly kind: 'ready';
          readonly file: string;
          readonly bytes: number;
          readonly format: FormatId;
          readonly release: () => Promise<void>;
        }
      | { readonly kind: 'pending'; readonly job: JobView }
    >
  >;
}
