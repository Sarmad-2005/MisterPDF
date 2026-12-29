/**
 * How the structure engine's binary appears in a build — FR-501.
 *
 * Exported for `apps/web/src/bundle.test.ts`, which reads `dist` to assert that the engine is
 * fetched on interaction and from its own routes only. The pattern is an engine fact — the
 * name its glue and its emitted asset carry — so it lives inside the boundary with the rest of
 * them, and the test names the capability rather than the engine.
 *
 * Shaped like something a bundler emits, not like a word. A bare, case-insensitive search for
 * the engine's name was the first version and matched every chunk containing pdf-lib, because
 * the Standard-14 font data it embeds as base64 contains that run of letters. The emitted asset
 * is named `qpdf-<hash>.wasm` and the glue asks `locateFile` for `qpdf.wasm`, so a reference to
 * either is a chunk that can cause 1.27MB to be fetched — the property worth asserting.
 */
export const STRUCTURE_ENGINE_BINARY = /qpdf[A-Za-z0-9_.-]*\.wasm/;
