/**
 * Reading the selected files, at the moment a run starts — PR-12, HW-02, INV-6.
 *
 * Separate from `acceptFiles` deliberately: see the note there for why the bytes are not
 * read at intake. Briefly — documents are transferred to the worker rather than cloned, a
 * transfer detaches the sender's buffers, and a selection whose contents evaporated because
 * a run failed is not a selection a user can retry from.
 *
 * The reads run concurrently. The work is the browser's file I/O rather than anything on the
 * main thread, so awaiting them in sequence would make a ten-file merge wait ten times for
 * no reason.
 */

import { asFileContent, type InputDocument } from '@misterpdf/core';

import type { AcceptedFile } from './accept.js';

/**
 * Load the contents of files intake has already accepted.
 *
 * The documents come back in the order they were given, which for FR-101 is the order the
 * user arranged — `Promise.all` preserves it, where resolving each into an array as it
 * finished would not.
 *
 * `onRead` is called with the running count as each file lands, which is what lets a
 * ten-file merge show determinate progress through the one part of a run the bridge's
 * deadlines do not cover (UI-04). It counts *completions* rather than positions, because
 * the reads finish in whatever order the browser's I/O returns them: a report keyed to the
 * index would go 1, 4, 2, 5, 3 and a bar driven by it would jump backwards.
 */
export async function readDocuments(
  accepted: readonly AcceptedFile[],
  onRead?: (completed: number) => void,
): Promise<readonly InputDocument[]> {
  let completed = 0;
  return Promise.all(
    accepted.map(async (entry): Promise<InputDocument> => {
      const bytes = new Uint8Array(await entry.file.arrayBuffer());
      completed += 1;
      onRead?.(completed);
      return { name: entry.name, bytes: asFileContent(bytes), format: entry.format };
    }),
  );
}
