/**
 * @misterpdf/archive — one ZIP packer, for every tier that produces a set of documents.
 *
 * A leaf over `packages/core`, depending on `fflate` and nothing else. It exists because
 * INV-1 forbids `packages/tools-client` from importing `packages/ui`, and both of them
 * needed to pack an archive — so the boundary pointed at a third place rather than at
 * either of theirs. See `zip.ts` for the naming decision (D-10).
 */

export { packArchive } from './zip.js';
