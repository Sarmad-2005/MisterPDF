/**
 * Which passwords the pinned engine can carry — FR-116, FR-501.
 *
 * One line of logic, deliberately duplicated from `passwordIsUsable` in
 * `packages/tools-client`, and `password.test.ts` is what makes the duplication safe: it
 * imports both and asserts they agree over a sample that includes every shape either of them
 * could get wrong.
 *
 * ## Why it is not simply imported
 *
 * Because importing it would cost 166KB on this route and break FR-501. A *value* import of
 * `@misterpdf/tools-client` from an island pulls in the package's index, which statically
 * re-exports every tool, which statically imports pdf-lib — so the engine lands in the page's
 * own bundle and is fetched on page load rather than on interaction. `routes.test.ts` asserts
 * exactly that per island, and it is the assertion that caught this file not existing.
 *
 * The alternative considered and rejected was to drop the check here and let the run refuse.
 * It would be correct and it would be worse: the user fills in a form, presses the button,
 * waits for a worker and 355KB of WebAssembly to load, and is then told their password is not
 * acceptable. UI-10 asks for cause and corrective action, and the moment to give them is while
 * the field is still in front of the person.
 *
 * ## The rule itself
 *
 * A password beginning with a dash is one the pinned engine cannot carry when encrypting.
 * `canCarryPassword` in `packages/tools-client/src/engines/structure/capability.ts` says why and
 * which engine version lifts it — so this is a property of the pinned engine, and whoever raises
 * the version can delete this file and the tool's copy together.
 */

/** Whether the pinned engine can carry this password. The island's copy of the tool's rule. */
export function passwordIsUsable(password: string): boolean {
  return !password.startsWith('-');
}
