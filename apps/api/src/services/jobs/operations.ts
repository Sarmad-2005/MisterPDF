/**
 * The operations the server tier offers, by the name a request uses — FR-222, FR-601.
 *
 * `echo` returns its input unchanged through the whole pipeline, and proves the pipeline.
 * The conversions of the FR-200 series are the rest: each names the formats it accepts and
 * what it does, and nothing else in the pipeline changes when one is added.
 *
 * Two ways an operation executes, because they are two different kinds of work:
 *
 * - `program`: a command run inside the job's sandbox, against the job's scratch directory.
 * - `office-to-pdf`: the office conversion engine, then the PDF structure engine to remove
 *   what the first wrote about itself (FR-800 to FR-802). Each engine program runs in a
 *   container of its own, through the adapters in `packages/engines` (FR-227, INV-2).
 * - `ocr-pdf`: the PDF structure engine finds the scanned pages and hands back their
 *   pictures, the OCR engine recognises them into an invisible text layer, and the structure
 *   engine lays that layer over the pages it came from (FR-208).
 * - `pdf-to-office`: the PDF structure engine reads the document's own title, author and
 *   dates and checks that it is not entirely scanned, then the office conversion engine
 *   converts it and writes those properties into the package it returns (FR-205, FR-800).
 * - `pdf-to-spreadsheet`: the same reading and the same scan check, then the layout engine
 *   recognises the document's tables, and `packages/engines` writes them as a workbook with
 *   those properties and nothing about itself (FR-203, FR-800 to FR-802).
 * - `pdf-to-word`: the same reading and scan check, then the layout engine reflows the
 *   document into HTML and the office conversion engine imports that as a Word document,
 *   with those properties (FR-201, FR-800).
 * - `html-to-pdf`: the HTML renderer prints pasted markup, or the page at an address, and
 *   the PDF structure engine removes what the browser wrote about itself (FR-207, FR-801).
 *   Every request the page makes passes SEC-06's allowlist in the renderer.
 * - `repair-pdf`: the PDF structure engine rebuilds the document's cross-reference table and
 *   trailer and writes back every object it can read (FR-210). Nothing new is made, so the
 *   document's own metadata is what the output carries, as with OCR.
 */

import type { FormatId } from '@misterpdf/core';
import { ECHO_PROGRAM, type OfficeFormat, type SandboxProgram } from '@misterpdf/engines';

export type Execution =
  | { readonly kind: 'program'; readonly program: SandboxProgram }
  | { readonly kind: 'office-to-pdf' }
  | { readonly kind: 'ocr-pdf' }
  | { readonly kind: 'pdf-to-office'; readonly to: OfficeFormat }
  | { readonly kind: 'pdf-to-spreadsheet' }
  | { readonly kind: 'pdf-to-word' }
  | { readonly kind: 'repair-pdf' }
  | { readonly kind: 'html-to-pdf' };

export interface Operation {
  readonly id: string;
  /** Formats inspection must find, by content (FR-220), as this operation names them. */
  readonly accepts: readonly FormatId[];
  /**
   * What this operation takes a detected format to be, where that differs from what
   * inspection can tell. Content cannot tell a CSV from other text, so a spreadsheet
   * conversion reads text as CSV.
   */
  readonly readsAs?: Readonly<Partial<Record<FormatId, FormatId>>>;
  /**
   * Whether a web address may be submitted in place of a file (FR-207). The address is
   * refused at submission unless SEC-06's rule allows it, and its job's input is then `html`.
   */
  readonly takesAddress?: true;
  readonly execution: Execution;
  /** What the output is, given what the input was. */
  readonly outputFormat: (input: FormatId) => FormatId;
}

/** Every document format there is, except a bare archive, which is not a document. */
const DOCUMENTS: readonly FormatId[] = [
  'pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'xlsx', 'xls', 'ods', 'csv',
  'pptx', 'ppt', 'odp', 'jpg', 'png', 'html', 'md',
];

const toPdf = (): FormatId => 'pdf';
const OFFICE_TO_PDF: Execution = { kind: 'office-to-pdf' };

const ALL: readonly Operation[] = [
  { id: 'echo', accepts: DOCUMENTS, execution: { kind: 'program', program: ECHO_PROGRAM }, outputFormat: (input) => input },
  // FR-202
  { id: 'word-to-pdf', accepts: ['docx', 'doc', 'odt', 'rtf', 'txt'], execution: OFFICE_TO_PDF, outputFormat: toPdf },
  // FR-204
  {
    id: 'excel-to-pdf',
    accepts: ['xlsx', 'xls', 'ods', 'csv'],
    readsAs: { txt: 'csv' },
    execution: OFFICE_TO_PDF,
    outputFormat: toPdf,
  },
  // FR-206
  { id: 'powerpoint-to-pdf', accepts: ['pptx', 'ppt', 'odp'], execution: OFFICE_TO_PDF, outputFormat: toPdf },
  // FR-208
  { id: 'ocr-pdf', accepts: ['pdf'], execution: { kind: 'ocr-pdf' }, outputFormat: toPdf },
  // FR-205.
  { id: 'pdf-to-powerpoint', accepts: ['pdf'], execution: { kind: 'pdf-to-office', to: 'pptx' }, outputFormat: () => 'pptx' },
  // FR-203. Not the office engine, which has no spreadsheet output from PDF at all (OI-04).
  { id: 'pdf-to-excel', accepts: ['pdf'], execution: { kind: 'pdf-to-spreadsheet' }, outputFormat: () => 'xlsx' },
  // FR-201. Not `pdf-to-office`: OI-04 found the office engine's own Word output is a page of
  // positioned text boxes, so the layout engine reflows the document first.
  { id: 'pdf-to-word', accepts: ['pdf'], execution: { kind: 'pdf-to-word' }, outputFormat: () => 'docx' },
  // FR-210. Inspection lets a damaged PDF through for exactly this: it asks for the header only.
  { id: 'repair-pdf', accepts: ['pdf'], execution: { kind: 'repair-pdf' }, outputFormat: toPdf },
  // FR-207. Markup arrives as a file, and content cannot tell a fragment of markup from other
  // text, so text is read as markup; an address arrives as an address (SEC-06).
  {
    id: 'html-to-pdf',
    accepts: ['html'],
    readsAs: { txt: 'html' },
    takesAddress: true,
    execution: { kind: 'html-to-pdf' },
    outputFormat: toPdf,
  },
];

export const OPERATIONS: ReadonlyMap<string, Operation> = new Map(ALL.map((operation) => [operation.id, operation]));
