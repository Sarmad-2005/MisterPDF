/**
 * SEC-11 and FR-720: no error payload may contain file content, a file name or document
 * metadata.
 *
 * This file tests that at two levels.
 *
 * The type level is the one that matters, and it is checked by `make typecheck` rather
 * than by `make test`: each `@ts-expect-error` below fails the build if the construction
 * it marks turns out to be *legal*. An unused `@ts-expect-error` is itself an error, so
 * if the guard in `forbidden.ts` stops working, this file stops compiling. That is the
 * acceptance criterion — attempting to construct an error with a file buffer in it is a
 * type error — expressed as something CI can fail on.
 *
 * The runtime level is a backstop for the paths a type cannot see: it walks everything the
 * renderings emit and asserts that no binary value is anywhere in it.
 */

import { describe, expect, it } from 'vitest';

import { createError } from './create.js';
import type { ToolError } from './create.js';
import type { ContainsForbidden, DocumentMetadata, FileContent, FileName } from './forbidden.js';
import { ERROR_BRANCH_FIXTURES, ERROR_FIXTURES } from './fixtures.js';
import { ERROR_KINDS } from './kinds.js';
import { toAnalyticsEvent, toApiPayload, renderUserMessage } from './render.js';
import { en } from '../strings/en.js';

// ---------------------------------------------------------------------------------
// Type-level assertions.
// ---------------------------------------------------------------------------------

/** Fails to compile unless `T` is exactly `true`. */
type Expect<T extends true> = T;

// The aliases below are compile-time assertions. Nothing reads them at runtime; their
// only job is to be checked by tsc, and to stop compiling if the guard regresses.

// The guard recognises what it is for.
type _BufferIsForbidden = Expect<ContainsForbidden<FileContent>>;
type _PlainBufferIsForbidden = Expect<ContainsForbidden<Uint8Array>>;
type _ArrayBufferIsForbidden = Expect<ContainsForbidden<ArrayBuffer>>;
type _FileNameIsForbidden = Expect<ContainsForbidden<FileName>>;
type _MetadataIsForbidden = Expect<ContainsForbidden<DocumentMetadata>>;
// A Blob-shaped thing, matched structurally so that no DOM library is needed.
type _BlobIsForbidden = Expect<ContainsForbidden<{ arrayBuffer: () => Promise<ArrayBuffer> }>>;
// Nested, because a payload would hide one a level down.
type _NestedIsForbidden = Expect<ContainsForbidden<{ a: { b: { c: Uint8Array } } }>>;
type _InArrayIsForbidden = Expect<ContainsForbidden<readonly FileContent[]>>;
// A bare `string` field is a place for a file name, so it counts.
type _WideStringIsForbidden = Expect<ContainsForbidden<{ name: string }>>;
// `any` and `unknown` defeat every other check, so they are forbidden outright.
type _UnknownIsForbidden = Expect<ContainsForbidden<{ extra: unknown }>>;

// The guard does not condemn what the taxonomy is actually made of.
type _LiteralIsFine = Expect<ContainsForbidden<'pdf'> extends false ? true : false>;
type _NumberIsFine = Expect<ContainsForbidden<{ limitBytes: number }> extends false ? true : false>;
type _EmptyIsFine = Expect<ContainsForbidden<Record<string, never>> extends false ? true : false>;
type _NullableIsFine = Expect<
  ContainsForbidden<{ exitCode: number | null }> extends false ? true : false
>;
type _LiteralArrayIsFine = Expect<
  ContainsForbidden<{ accepted: readonly ('pdf' | 'docx')[] }> extends false ? true : false
>;

// The whole error shape, and everything the renderings emit from it, is clean. This is
// the assertion the requirement is really about: nothing forbidden can be in a ToolError,
// so nothing forbidden can come out of reading one.
type _ErrorIsClean = Expect<ContainsForbidden<ToolError> extends false ? true : false>;
type _DetailIsClean = Expect<ContainsForbidden<ToolError['detail']> extends false ? true : false>;
type _ApiDetailIsClean = Expect<
  ContainsForbidden<ReturnType<typeof toApiPayload>['detail']> extends false ? true : false
>;
type _AnalyticsEventIsClean = Expect<
  ContainsForbidden<ReturnType<typeof toAnalyticsEvent>> extends false ? true : false
>;

// ---------------------------------------------------------------------------------
// Construction is rejected at compile time.
//
// Each of these is the acceptance criterion in executable form. If the guard regresses,
// the `@ts-expect-error` becomes unused and the build fails.
// ---------------------------------------------------------------------------------

const buffer = new Uint8Array([0x25, 0x50, 0x44, 0x46]) as FileContent;
const fileName = 'passport-scan.pdf' as FileName;

function rejectedAtCompileTime(): void {
  // A buffer as an extra property on a literal.
  // @ts-expect-error - a file buffer may never enter an error payload (SEC-11)
  createError('Timeout', { limitMs: 1000, content: buffer });

  // The same, built as a variable first: this is the case excess property checks miss,
  // and the case `Safe<D>` exists for.
  const prebuilt = { limitMs: 1000, content: buffer };
  // @ts-expect-error - a file buffer may never enter an error payload, however it is built
  createError('Timeout', prebuilt);

  // A file name, even though it is a string.
  const named = { expectation: 'page-range' as const, fileName };
  // @ts-expect-error - a file name may never enter an error payload (FR-720)
  createError('InvalidInput', named);

  // Document metadata.
  const metadata = { stage: 'header' as const, metadata: {} as DocumentMetadata };
  // @ts-expect-error - document metadata may never enter an error payload (FR-720)
  createError('CorruptDocument', metadata);

  // A free-form string, which is where a file name arrives without anyone deciding to
  // put one there.
  const freeform = { expectation: 'page-range' as const, note: 'input was ' as string };
  // @ts-expect-error - no free-form string field: it is a place for file content to land
  createError('InvalidInput', freeform);

  // A plain Uint8Array, not just the branded type.
  const raw = { stage: 'process' as const, dump: new Uint8Array(8) };
  // @ts-expect-error - raw bytes are file content as far as an error payload is concerned
  createError('OutOfMemory', raw);

  // A kind that takes no detail cannot be given one.
  // @ts-expect-error - PasswordRequired carries no detail, least of all a buffer
  createError('PasswordRequired', { content: buffer });
}

// ---------------------------------------------------------------------------------
// Runtime backstop.
// ---------------------------------------------------------------------------------

/** Every binary shape a value could be, checked without a DOM library. */
function isBinary(value: unknown): boolean {
  if (value instanceof Uint8Array) return true;
  if (value instanceof ArrayBuffer) return true;
  if (ArrayBuffer.isView(value)) return true;
  if (typeof value === 'object' && value !== null) {
    const candidate = value as { arrayBuffer?: unknown; getReader?: unknown };
    if (typeof candidate.arrayBuffer === 'function') return true;
    if (typeof candidate.getReader === 'function') return true;
  }
  return false;
}

/** Every value reachable from `root`, including keys. */
function* walk(root: unknown): Generator<unknown> {
  const seen = new WeakSet<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    yield value;
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) continue;
      seen.add(value);
      if (Array.isArray(value)) {
        stack.push(...value);
        continue;
      }
      for (const [key, nested] of Object.entries(value)) {
        yield key;
        stack.push(nested);
      }
    }
  }
}

const everyFixture: readonly ToolError[] = [
  ...ERROR_KINDS.map((kind) => ERROR_FIXTURES[kind]),
  ...ERROR_BRANCH_FIXTURES,
];

describe('no rendering path emits file content', () => {
  it('finds no binary value anywhere in any error', () => {
    for (const error of everyFixture) {
      for (const value of walk(error)) {
        expect(isBinary(value), `${error.kind}`).toBe(false);
      }
    }
  });

  it('finds no binary value in anything the renderings produce', () => {
    for (const error of everyFixture) {
      const emitted = [
        renderUserMessage(error, en),
        toApiPayload(error, en),
        toAnalyticsEvent(error),
      ];
      for (const value of walk(emitted)) {
        expect(isBinary(value), `${error.kind}`).toBe(false);
      }
    }
  });

  it('serialises every error without loss, which it could not do if it held bytes', () => {
    // A buffer survives JSON.stringify as an object of numeric keys rather than failing,
    // so the assertion is that the round trip is lossless: anything binary would not be.
    for (const error of everyFixture) {
      expect(JSON.parse(JSON.stringify(error))).toEqual(error);
    }
  });

  it('keeps the thrown form free of prose', () => {
    // A thrown error's message reaches stack traces and uncaught-exception logs, so it
    // carries the stable code and nothing else (SEC-11).
    for (const error of everyFixture) {
      const payload = toApiPayload(error, en);
      expect(payload.code).not.toContain(' ');
    }
  });
});

describe('the compile-time rejections', () => {
  it('are a type-level assertion, exercised by make typecheck', () => {
    // The function is never called: its body would not compile if the guard regressed,
    // which is the assertion. This test exists so that the reference is not dead code.
    expect(typeof rejectedAtCompileTime).toBe('function');
  });
});
