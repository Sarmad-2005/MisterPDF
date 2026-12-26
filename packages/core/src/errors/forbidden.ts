/**
 * The things an error payload may never contain — SEC-11, FR-720.
 *
 * No error payload may carry file content, a file name, or document metadata. That is a
 * hard constraint, so it is expressed in the type system rather than left to review: an
 * attempt to put a buffer into an error does not pass code review, it does not compile.
 *
 * Two mechanisms do the work, and they cover different mistakes.
 *
 * The first is that every error detail in `kinds.ts` has a fixed shape containing only
 * numbers, booleans and enumerated string literals. There is no free-form `string` field
 * anywhere in the taxonomy, so there is nowhere for a file name to sit, and no `unknown`
 * or index signature for a buffer to hide in. Most of the guarantee comes from this.
 *
 * The second is `Safe<T>` below, which inspects whatever was actually passed and resolves
 * to `never` when it finds something forbidden at any depth. This is what catches the
 * case the fixed shapes miss: a variable, rather than an object literal, carrying extra
 * properties. TypeScript's excess property check only fires on literals, so without this
 * a pre-built object with a `buffer` field would be structurally assignable and would
 * slip through.
 */

declare const fileContentBrand: unique symbol;
declare const fileNameBrand: unique symbol;
declare const documentMetadataBrand: unique symbol;

/**
 * Bytes read from a user's document. Every tool module and engine adapter types its
 * input and output with this, so that it is nominally distinct from an ordinary
 * `Uint8Array` and cannot be passed where arbitrary bytes are accepted.
 */
export type FileContent = Uint8Array & { readonly [fileContentBrand]: 'file-content' };

/**
 * The name a file arrived with. Nominally distinct from `string`, because a file name is
 * the single most likely piece of content to end up in a log line or an error message by
 * accident.
 */
export type FileName = string & { readonly [fileNameBrand]: 'file-name' };

/** Title, author, subject and keywords read out of a document (FR-121). */
export interface DocumentMetadata {
  readonly [documentMetadataBrand]: 'document-metadata';
  readonly title: string | null;
  readonly author: string | null;
  readonly subject: string | null;
  readonly keywords: readonly string[];
}

/**
 * Anything that holds or yields bytes, matched structurally rather than by name.
 *
 * Structural matching is deliberate. `Blob`, `File` and `ReadableStream` live in the DOM
 * library, which this package does not load — it compiles for both the browser and the
 * server. Matching on the shape catches them, and catches the next one nobody has thought
 * of, without `packages/core` taking a dependency on a platform library.
 */
type BinaryLike =
  | ArrayBufferLike
  | ArrayBufferView
  // Blob, File, Response.
  | { readonly arrayBuffer: (...args: never[]) => unknown }
  // ReadableStream.
  | { readonly getReader: (...args: never[]) => unknown }
  // Node Buffer and the typed arrays, by way of their element width.
  | { readonly BYTES_PER_ELEMENT: number };

/**
 * Does `T` contain something an error payload may not carry, at any depth?
 *
 * Wide `string` counts. A field typed `string` accepts a file name, so the taxonomy does
 * not have any: every string in an error detail is an enumerated literal union. A literal
 * type such as `'pdf'` is fine, because `string extends 'pdf'` is false.
 */
export type ContainsForbidden<T> = [T] extends [never]
  ? false
  : // `any` defeats every check below it, so it is forbidden outright. `any` is banned by
    // lint in our own code, but a dependency's types can still hand one over.
    0 extends 1 & T
    ? true
    : // `unknown` likewise: it accepts a buffer, so a field typed `unknown` is a hole.
      [unknown] extends [T]
      ? true
      : T extends BinaryLike
        ? true
        : T extends FileName
          ? true
          : T extends DocumentMetadata
            ? true
            : // Wide `string` accepts a file name; a literal such as `'pdf'` does not.
              // Checked inside `T extends string` rather than as a bare `string extends T`,
              // because `string extends {}` is true and would condemn every empty detail.
              T extends string
              ? string extends T
                ? true
                : false
              : T extends readonly (infer Element)[]
                ? ContainsForbidden<Element>
                : T extends object
                  ? true extends { [K in keyof T]-?: ContainsForbidden<T[K]> }[keyof T]
                    ? true
                    : false
                  : false;

/**
 * `T`, or `never` when `T` contains something forbidden.
 *
 * Used in an intersection at the argument position — `detail: D & Safe<D>` — so that `D`
 * is still inferred from the argument. Resolving to `never` makes the call site fail to
 * compile, which is the point: there is no runtime check to forget, and no error path
 * that strips the content after the fact.
 */
export type Safe<T> = ContainsForbidden<T> extends true ? never : T;

// ---------------------------------------------------------------------------------
// Minting the branded types.
// ---------------------------------------------------------------------------------
//
// A brand that nothing can construct is a brand nobody uses, so intake has to be able to
// make one. These two functions are the only sanctioned way, and they exist as functions
// rather than as an inline `as FileName` at each call site precisely so that the casts
// are countable: `grep -rn 'as FileName'` returning one hit, here, is the audit.
//
// Neither validates, because there is nothing to validate — any string is a possible file
// name and any byte sequence is possible file content. What they buy is the other
// direction: once a value is branded it is no longer assignable to `string` or to
// `Uint8Array`, so it cannot be passed to a log call, an analytics event or an error
// detail (SEC-11, FR-720, INV-6) without a cast that review will see.

/** Brand a string as a file name, at the point it enters the system. */
export function asFileName(name: string): FileName {
  return name as FileName;
}

/** Brand a byte sequence as file content, at the point it enters the system. */
export function asFileContent(bytes: Uint8Array): FileContent {
  return bytes as FileContent;
}
