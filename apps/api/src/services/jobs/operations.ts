/**
 * The operations the server tier offers, by the name a request uses — FR-222, FR-601.
 *
 * One today: `echo`, which returns its input unchanged through the whole pipeline. The
 * conversion tools of the FR-200 series are added here, each naming the formats it accepts
 * and the program it runs inside the sandbox; nothing else in the pipeline changes.
 */

import type { FormatId } from '@misterpdf/core';
import { ECHO_PROGRAM, type SandboxProgram } from '@misterpdf/engines';

export interface Operation {
  readonly id: string;
  /** Formats inspection must find, by content (FR-220). */
  readonly accepts: readonly FormatId[];
  readonly program: SandboxProgram;
  /** What the output is, given what the input was. */
  readonly outputFormat: (input: FormatId) => FormatId;
}

/** Every document format there is, except a bare archive, which is not a document. */
const DOCUMENTS: readonly FormatId[] = [
  'pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'xlsx', 'xls', 'ods', 'csv',
  'pptx', 'ppt', 'odp', 'jpg', 'png', 'html', 'md',
];

export const OPERATIONS: ReadonlyMap<string, Operation> = new Map([
  ['echo', { id: 'echo', accepts: DOCUMENTS, program: ECHO_PROGRAM, outputFormat: (input: FormatId) => input }],
]);
