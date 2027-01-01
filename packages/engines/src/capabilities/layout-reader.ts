/**
 * Reading a page's layout — what is a table, a heading, a paragraph, and in what order they
 * are read. FR-203's tables, and FR-201's reflowed document.
 *
 * A PDF records where each glyph is drawn and nothing about what the glyphs make up. A
 * table in a PDF is text placed in a grid, and often lines drawn between it; which text is
 * a cell, which cells make a row and which row is the header is not in the file. The engine
 * behind this capability infers it. So what it returns is a reading of the page, and it can
 * be wrong in ways no parse error reports — which is why FR-203's interface says accuracy
 * depends on the source.
 */

import type { Engine, EngineCall, EngineOutcome } from './engine.js';

export interface LayoutRequest {
  readonly document: Uint8Array;
}

/** One cell as the engine recognised it. Positions are zero-based, within its table. */
export interface RecognisedCell {
  readonly row: number;
  readonly column: number;
  /** How many rows and columns the cell covers: 1 for an ordinary cell. */
  readonly rowSpan: number;
  readonly columnSpan: number;
  /** The cell's text, as the document's text layer has it. */
  readonly text: string;
  /** Whether the engine read the cell as a column header. */
  readonly header: boolean;
}

export interface RecognisedTable {
  /** One-based: the page the table starts on. */
  readonly pageNumber: number;
  readonly rows: number;
  readonly columns: number;
  /** Each cell once, at its top-left position. A position no cell covers is empty. */
  readonly cells: readonly RecognisedCell[];
}

export interface LayoutReader extends Engine {
  readonly capability: 'layout-analysis';
  /**
   * Every table in the document, in reading order. A table continued across a page break is
   * two tables. An empty list means the engine found none, which is an answer, not a failure.
   *
   * A document with more pages than the adapter's limit fails as `UnsupportedFormat`
   * (`too-many-pages`) before the engine reads any of it: table recognition costs seconds a
   * page, and the job's deadline is two minutes.
   */
  tables(request: LayoutRequest, call: EngineCall): Promise<EngineOutcome<readonly RecognisedTable[]>>;

  /**
   * The document reflowed as HTML (UTF-8): headings, paragraphs, lists and tables in reading
   * order, and pictures embedded as data, so that nothing in it refers outside itself. The
   * page's look is not kept: fonts, positions, columns and spacing are the engine's reading of
   * structure, not a copy of the drawing (OI-04). A running header or footer — text repeated
   * on every page, or a page number — is left out; anything else the engine read as one is
   * kept, because it is sometimes wrong about that and the loss is silent. Same page limit.
   */
  reflow(request: LayoutRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
}
