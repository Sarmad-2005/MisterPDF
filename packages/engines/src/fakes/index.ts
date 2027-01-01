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
  FakeJobSandboxOptions,
  FakeLayoutReaderOptions,
  FakeOcrEngineOptions,
} from './fakes.js';
export {
  FakeDocumentConverter,
  FakeHtmlRenderer,
  FakeJobSandbox,
  FakeLayoutReader,
  FAKE_REFLOW,
  FAKE_TABLE,
  FakeOcrEngine,
  FakePageRasterizer,
  FakePdfStructureTool,
} from './fakes.js';
