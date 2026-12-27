/**
 * The analytics hook — FR-703, FR-720, FR-721, INV-6.
 *
 * Two things are worth testing here and the first is a type, not a value: that a
 * `ToolRunEvent` cannot carry a file name, file content or document metadata. FR-720 is a
 * requirement about what is recorded, so the check that matters is the one that fails
 * before anything runs.
 */

import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createError } from '../errors/create.js';
import type { ContainsForbidden } from '../errors/forbidden.js';

import { failureFieldsOf, noAnalytics, report, type ToolRunEvent } from './events.js';

type Expect<T extends true> = T;

/**
 * FR-720, as a compile-time fact.
 *
 * The same check `createError` applies to an error detail, applied to the event type. A
 * field typed `string` or `unknown` added to `ToolRunEvent` makes this `never` and the file
 * stops compiling — which is the point: by the time forty-one tools emit this, a field
 * added in good faith is how a document title reaches a collector.
 */
type _EventCarriesNothingForbidden = Expect<
  ContainsForbidden<ToolRunEvent> extends false ? true : false
>;

const completed: ToolRunEvent = {
  tool: 'merge-pdf',
  outcome: 'completed',
  inputCount: 3,
  outputCount: 1,
  durationMs: 1_800,
};

describe('the event', () => {
  it('describes the operation and nothing about the documents', () => {
    // Enumerated, counted and timed. Nothing here can be reconstructed into any part of a
    // user's file, which is the whole of FR-720 at this layer.
    expect(Object.keys(completed).sort()).toEqual([
      'durationMs',
      'inputCount',
      'outcome',
      'outputCount',
      'tool',
    ]);
  });

  it('serialises to something with no file name in it', () => {
    // The guarantee is the product's, not TypeScript's: this is what would fail if a
    // future field carried one.
    expect(JSON.stringify(completed)).not.toMatch(/\.pdf/);
  });

  it('types the event as carrying nothing forbidden', () => {
    expectTypeOf<ContainsForbidden<ToolRunEvent>>().toEqualTypeOf<false>();
  });
});

describe('failureFieldsOf', () => {
  it('reports the taxonomy class and the stable code', () => {
    expect(failureFieldsOf(createError('CorruptDocument', { stage: 'page-tree' }))).toEqual({
      failureClass: 'document_unreadable',
      failureCode: 'corrupt_document',
    });
  });

  it('groups kinds by class while keeping them apart by code', () => {
    // Why both fields exist. `user_input` covers three different mistakes, and a spike in
    // the class is only explainable if the code is there too.
    const range = failureFieldsOf(createError('InvalidInput', { expectation: 'page-range' }));
    const size = failureFieldsOf(createError('FileTooLarge', { limitBytes: 1, actualBytes: 2 }));

    expect(range.failureClass).toBe(size.failureClass);
    expect(range.failureCode).not.toBe(size.failureCode);
  });

  it('carries nothing from the error detail beyond its classification', () => {
    const fields = failureFieldsOf(createError('Timeout', { limitMs: 30_000 }));
    expect(Object.keys(fields).sort()).toEqual(['failureClass', 'failureCode']);
  });
});

describe('report', () => {
  it('hands the event to the sink', () => {
    const sink = vi.fn();
    report(sink, completed);
    expect(sink).toHaveBeenCalledWith(completed);
  });

  /**
   * FR-721: collection shall not block or delay any processing operation.
   *
   * The user merged their files. A measurement problem is ours, and it must not surface as
   * a failed run — which is exactly what would happen if this rethrew, because the only
   * caller is the one that resolves a run's outcome.
   */
  it('swallows a sink that throws', () => {
    expect(() =>
      report(() => {
        throw new Error('collector unreachable');
      }, completed),
    ).not.toThrow();
  });

  it('collects nothing by default', () => {
    // The right default for a product whose claim is that nothing leaves the device.
    expect(() => report(noAnalytics, completed)).not.toThrow();
    expect(noAnalytics(completed)).toBeUndefined();
  });

  it('is synchronous, so no caller can await it', () => {
    // A hook returning a promise is a hook somebody awaits, and the first one that does
    // puts a network round trip in front of a user's result.
    expect(report(noAnalytics, completed)).toBeUndefined();
  });
});
