/**
 * `@misterpdf/engines/fakes` — the fake adapters, for tests of code that calls an engine.
 *
 * A separate entry point so that nothing importing the package for its real adapters
 * receives these by accident.
 */

export type {
  FakeBehaviour,
  FakeDocumentConverterOptions,
  FakeHtmlRendererOptions,
  FakeOcrEngineOptions,
} from './fakes.js';
export { FakeDocumentConverter, FakeHtmlRenderer, FakeOcrEngine, FakePdfStructureTool } from './fakes.js';
