/**
 * The page loop — FR-112, FR-113, PR-12, HW-02, REL-03.
 *
 * Driven with stand-ins for the two seams, because Node has no canvas: `page.render` fails
 * whichever build of pdf.js is loaded, so a test of the real drawer would only ever assert
 * that Node is not a browser. What is asserted instead is everything the drawer is not — the
 * order pages come back in, the progress reports, the budget refusals, and the releases.
 *
 * **The releases are the point of this suite.** A rasteriser that forgets `page.cleanup()` or
 * `task.destroy()` works perfectly on a four-page document and kills a phone on a two-hundred
 * page one, and nothing about its output looks different. Counting the calls is the only
 * evidence available here, and it is evidence of exactly the thing HW-02 is about.
 */

import { describe, expect, it } from 'vitest';
import { ToolErrorException, type ToolError } from '@misterpdf/core';

import { recordingContext } from '../testing/harness.js';
import { pixelSizeFor, pixelsIn } from './dpi.js';
import { rasterisePages, type RasterEngine, type RasterRequest, type RasterisedPage } from './render.js';

const MEGABYTE = 1_024 * 1_024;

/** A4 in points, so the pixel sizes below are the verifiable ones from `dpi.test.ts`. */
const A4 = Object.freeze({ widthPt: 595.28, heightPt: 841.89 });

interface Recorder {
  readonly engine: RasterEngine;
  readonly cleanups: number[];
  readonly drawn: number[];
  readonly destroyed: { count: number };
}

/**
 * A document of `pageCount` A4 pages, and a drawer that encodes a fixed number of bytes.
 *
 * `bytesPerPage` is a parameter because the overrun check is about real output size, and the
 * only way to test it without a canvas is to decide what the drawer produces.
 */
function recordingEngine(pageCount: number, bytesPerPage = 1_000, failOnPage?: number): Recorder {
  const cleanups: number[] = [];
  const drawn: number[] = [];
  const destroyed = { count: 0 };

  const engine: RasterEngine = {
    open: () =>
      Promise.resolve({
        numPages: pageCount,
        getPage: (oneBased: number) =>
          Promise.resolve({
            getViewport: ({ scale }: { scale: number }) => ({
              width: A4.widthPt * scale,
              height: A4.heightPt * scale,
            }),
            render: () => ({ promise: Promise.resolve() }),
            cleanup: () => {
              cleanups.push(oneBased - 1);
            },
          }),
        destroy: () => {
          destroyed.count += 1;
          return Promise.resolve();
        },
      }),
    draw: (_page, _size, _scale, _format, _quality) => {
      const index = drawn.length;
      drawn.push(index);
      if (failOnPage === index) {
        return Promise.reject(new RangeError('alloc'));
      }
      return Promise.resolve(new Uint8Array(bytesPerPage));
    },
  };

  return { engine, cleanups, drawn, destroyed };
}

function requestOf(patch: Partial<RasterRequest> = {}): RasterRequest {
  return {
    bytes: new Uint8Array([1, 2, 3]),
    pages: [0],
    dpi: 150,
    format: 'jpg',
    quality: 0.8,
    maxOutputBytes: 400 * MEGABYTE,
    maxDocuments: 500,
    ...patch,
  };
}

/** Run, collecting the pages it reported. */
async function rasterise(
  request: RasterRequest,
  recorder: Recorder,
  signal?: AbortSignal,
): Promise<RasterisedPage[]> {
  const { ctx } = recordingContext(signal);
  const produced: RasterisedPage[] = [];
  await rasterisePages(request, ctx, (page) => produced.push(page), recorder.engine);
  return produced;
}

/** Run and return the kind it refused with, the way `refusalOf` does for a whole tool. */
async function refusal(
  request: RasterRequest,
  recorder: Recorder,
  signal?: AbortSignal,
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext(signal);
  const thrown: unknown = await rasterisePages(request, ctx, () => undefined, recorder.engine).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

describe('rendering the selected pages', () => {
  it('reports every page of a document', async () => {
    const recorder = recordingEngine(3);
    const produced = await rasterise(requestOf({ pages: [0, 1, 2] }), recorder);

    expect(produced.map((page) => page.index)).toEqual([0, 1, 2]);
  });

  it('reports only the pages that were selected', async () => {
    const recorder = recordingEngine(5);
    const produced = await rasterise(requestOf({ pages: [1, 3] }), recorder);

    expect(produced.map((page) => page.index)).toEqual([1, 3]);
    expect(recorder.drawn).toHaveLength(2);
  });

  it('reports pages in the order they were selected, not in document order', async () => {
    // The caller decides the order; an index is a page of the document rather than a position
    // in the run, which is what makes an output name derivable from it.
    const recorder = recordingEngine(5);
    const produced = await rasterise(requestOf({ pages: [3, 0, 1] }), recorder);

    expect(produced.map((page) => page.index)).toEqual([3, 0, 1]);
  });

  it('carries each page\u2019s rendered size, measured from its own viewport', async () => {
    const recorder = recordingEngine(1);
    const produced = await rasterise(requestOf({ pages: [0], dpi: 300 }), recorder);

    expect(produced[0]?.size).toEqual(pixelSizeFor(A4, 300));
  });

  it('renders at the resolution it was given', async () => {
    const recorder = recordingEngine(1);
    const at72 = await rasterise(requestOf({ dpi: 72 }), recorder);
    const again = recordingEngine(1);
    const at300 = await rasterise(requestOf({ dpi: 300 }), again);

    expect(pixelsIn(at300[0]!.size)).toBeGreaterThan(pixelsIn(at72[0]!.size) * 17);
  });
});

describe('releasing what it allocated', () => {
  it('cleans up every page it opened, including the ones it only measured', async () => {
    // Each page is opened twice — once to measure, once to draw — and both have to be
    // released. A measuring pass that leaked would be invisible in the output and fatal at
    // two hundred pages.
    const recorder = recordingEngine(3);
    await rasterise(requestOf({ pages: [0, 1, 2] }), recorder);

    expect(recorder.cleanups).toEqual([0, 1, 2, 0, 1, 2]);
  });

  it('cleans up a page whose drawing failed', async () => {
    const recorder = recordingEngine(3, 1_000, 1);
    await refusal(requestOf({ pages: [0, 1, 2] }), recorder);

    // Three measured, then two attempted: the failing page is still released.
    expect(recorder.cleanups).toEqual([0, 1, 2, 0, 1]);
  });

  it('destroys the document after a successful run', async () => {
    const recorder = recordingEngine(2);
    await rasterise(requestOf({ pages: [0, 1] }), recorder);

    expect(recorder.destroyed.count).toBe(1);
  });

  it('destroys the document after a failed run', async () => {
    // Without this, every failed conversion leaves a pdf.js worker behind, which on a phone
    // is the third attempt failing for no reason the user can see.
    const recorder = recordingEngine(2, 1_000, 0);
    await refusal(requestOf({ pages: [0, 1] }), recorder);

    expect(recorder.destroyed.count).toBe(1);
  });

  it('destroys the document after a refusal that happens before any drawing', async () => {
    const recorder = recordingEngine(2);
    await refusal(requestOf({ pages: [5] }), recorder);

    expect(recorder.destroyed.count).toBe(1);
  });
});

describe('what it reports while working', () => {
  it('reports the load, then one determinate step per page', async () => {
    const { ctx, progress } = recordingContext();
    const recorder = recordingEngine(3);
    await rasterisePages(requestOf({ pages: [0, 1, 2] }), ctx, () => undefined, recorder.engine);

    expect(progress[0]).toEqual({ determinacy: 'indeterminate', stage: 'load' });
    expect(progress.filter((report) => report.stage === 'process')).toEqual([
      { determinacy: 'determinate', stage: 'process', completed: 0, total: 3 },
      { determinacy: 'determinate', stage: 'process', completed: 1, total: 3 },
      { determinacy: 'determinate', stage: 'process', completed: 2, total: 3 },
      { determinacy: 'determinate', stage: 'process', completed: 3, total: 3 },
    ]);
  });

  it('counts the selected pages rather than the document\u2019s length', async () => {
    const { ctx, progress } = recordingContext();
    const recorder = recordingEngine(100);
    await rasterisePages(requestOf({ pages: [0, 1] }), ctx, () => undefined, recorder.engine);

    expect(progress.filter((report) => report.stage === 'process').at(-1)).toEqual({
      determinacy: 'determinate',
      stage: 'process',
      completed: 2,
      total: 2,
    });
  });
});

describe('what it refuses', () => {
  it('refuses a page the document has not got', async () => {
    const recorder = recordingEngine(3);
    expect(await refusal(requestOf({ pages: [3] }), recorder)).toEqual({
      kind: 'InvalidInput',
      detail: { expectation: 'page-selection' },
    });
  });

  it('refuses a negative page index, which only a caller can produce', async () => {
    const recorder = recordingEngine(3);
    expect((await refusal(requestOf({ pages: [-1] }), recorder))?.detail).toEqual({
      expectation: 'page-selection',
    });
  });

  it('refuses an unaffordable run before drawing a single page', async () => {
    // The whole value of projecting: the user is told before the wait rather than after it.
    const recorder = recordingEngine(200);
    const pages = Array.from({ length: 200 }, (_unused, index) => index);

    const error = await refusal(
      requestOf({ pages, dpi: 300, format: 'png', maxOutputBytes: 400 * MEGABYTE }),
      recorder,
    );

    expect(error).toEqual({ kind: 'OutOfMemory', detail: { stage: 'assemble' } });
    expect(recorder.drawn).toEqual([]);
  });

  it('stops a run whose real output overruns what the projection allowed', async () => {
    // The projection let this through; the measurement did not. Four pages at 40MB each
    // against a 100MB ceiling, which no projection from a page count could have known.
    const recorder = recordingEngine(4, 40 * MEGABYTE);
    const error = await refusal(
      requestOf({ pages: [0, 1, 2, 3], maxOutputBytes: 100 * MEGABYTE }),
      recorder,
    );

    expect(error).toEqual({ kind: 'OutOfMemory', detail: { stage: 'assemble' } });
    // Stopped part-way rather than after finishing: three drawn, the third one over the line.
    expect(recorder.drawn).toHaveLength(3);
  });

  it('classifies a failed allocation during drawing as running out of memory', async () => {
    const recorder = recordingEngine(2, 1_000, 0);
    expect(await refusal(requestOf({ pages: [0, 1] }), recorder)).toEqual({
      kind: 'OutOfMemory',
      detail: { stage: 'process' },
    });
  });

  it('classifies an encrypted document from the engine\u2019s own exception name', async () => {
    const failure = new Error('no password');
    failure.name = 'PasswordException';
    const recorder = recordingEngine(1);
    const engine: RasterEngine = { ...recorder.engine, open: () => Promise.reject(failure) };

    expect(await refusal(requestOf(), { ...recorder, engine })).toEqual({
      kind: 'PasswordRequired',
      detail: {},
    });
  });

  it('classifies a damaged document as damaged', async () => {
    const failure = new Error('bad xref');
    failure.name = 'InvalidPDFException';
    const recorder = recordingEngine(1);
    const engine: RasterEngine = { ...recorder.engine, open: () => Promise.reject(failure) };

    expect((await refusal(requestOf(), { ...recorder, engine }))?.kind).toBe('CorruptDocument');
  });

  it('carries nothing from the document in a refusal', async () => {
    const failure = new Error('bad xref in secret-contract.pdf');
    failure.name = 'InvalidPDFException';
    const recorder = recordingEngine(1);
    const engine: RasterEngine = { ...recorder.engine, open: () => Promise.reject(failure) };

    const error = await refusal(requestOf(), { ...recorder, engine });
    expect(JSON.stringify(error)).not.toContain('secret-contract');
  });
});

describe('cancellation', () => {
  it('stops without reporting a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const recorder = recordingEngine(3);

    expect(await refusal(requestOf({ pages: [0, 1, 2] }), recorder, controller.signal)).toBeUndefined();
  });

  it('stops part-way through a document', async () => {
    const controller = new AbortController();
    const recorder = recordingEngine(10);
    const drawn: number[] = [];
    const engine: RasterEngine = {
      ...recorder.engine,
      draw: (page, size, scale, format, quality, covers) => {
        drawn.push(drawn.length);
        if (drawn.length === 2) controller.abort();
        return recorder.engine.draw!(page, size, scale, format, quality, covers);
      },
    };

    const { ctx } = recordingContext(controller.signal);
    const thrown: unknown = await rasterisePages(
      requestOf({ pages: [0, 1, 2, 3, 4] }),
      ctx,
      () => undefined,
      engine,
    ).then(() => undefined, (error: unknown) => error);

    expect(thrown).not.toBeInstanceOf(ToolErrorException);
    expect(drawn.length).toBeLessThan(5);
  });
});

describe('the engine it opens by default', () => {
  it('uses the real opener and drawer when none are given', async () => {
    // The defaults are what a tool relies on, and a test that always passes stand-ins would
    // never notice if they stopped being wired. Node has no canvas, so this asserts that the
    // real path was reached rather than that it succeeded.
    const { ctx } = recordingContext();
    const thrown: unknown = await rasterisePages(
      requestOf({ bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]) }),
      ctx,
      () => undefined,
    ).then(() => undefined, (error: unknown) => error);

    expect(thrown).toBeInstanceOf(ToolErrorException);
    expect((thrown as ToolErrorException).error.kind).toBe('CorruptDocument');
  });
});

describe('covers (FR-122)', () => {
  /** A drawer that records the covers it was handed for each page, keyed by draw order. */
  function coverRecorder(pageCount: number): { engine: RasterEngine; seen: number[][] } {
    const seen: number[][] = [];
    const base = recordingEngine(pageCount).engine;
    return {
      seen,
      engine: {
        ...base,
        draw: (_page, _size, _scale, _format, _quality, covers) => {
          seen.push(covers.map((cover) => cover.width));
          return Promise.resolve(new Uint8Array(10));
        },
      },
    };
  }

  it("hands each page its own covers and none of another page's", async () => {
    const recorder = coverRecorder(4);
    const { ctx } = recordingContext();
    const narrow = { leftFraction: 0, bottomFraction: 0, widthFraction: 0.1, heightFraction: 0.1 };
    const wide = { leftFraction: 0, bottomFraction: 0, widthFraction: 0.5, heightFraction: 0.1 };
    await rasterisePages(
      requestOf({ pages: [1, 3], covers: new Map([[3, [narrow, wide]], [1, [wide]]]) }),
      ctx,
      () => undefined,
      recorder.engine,
    );
    // Page 2 has one wide cover, page 4 a narrow and a wide one, in the order they were given.
    expect(recorder.seen).toHaveLength(2);
    expect(recorder.seen[0]).toHaveLength(1);
    expect(recorder.seen[1]).toHaveLength(2);
    expect(recorder.seen[1]?.[0]).toBeLessThan(recorder.seen[1]?.[1] ?? 0);
  });

  it('hands a page the map does not name no covers at all', async () => {
    const recorder = coverRecorder(2);
    const { ctx } = recordingContext();
    await rasterisePages(requestOf({ pages: [0, 1] }), ctx, () => undefined, recorder.engine);
    expect(recorder.seen).toEqual([[], []]);
  });
});
