/**
 * Reordering a selection — FR-101.
 *
 * Pure functions over an immutable list, separate from the component that renders it. Both
 * ways of reordering go through these: dragging, and the move-up and move-down controls
 * that make the same operation reachable from a keyboard (UI-07, WCAG 2.1 AA — a drag
 * handle alone is not an accessible control).
 *
 * One implementation rather than two is the point. A list where dragging and the buttons
 * disagree about what "move up" means is a bug nobody finds until someone uses both.
 */

/**
 * Move the item at `from` so that it sits at `to`.
 *
 * Out-of-range indices return the list unchanged rather than throwing. A drop outside the
 * list, or a move-up on the first item, is a gesture that means nothing — not a failure to
 * report, and certainly not an error kind.
 */
export function moveItem<T>(items: readonly T[], from: number, to: number): readonly T[] {
  if (from === to) return items;
  if (from < 0 || from >= items.length) return items;
  if (to < 0 || to >= items.length) return items;

  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return items;
  next.splice(to, 0, moved);
  return next;
}

/** Remove the item at `index`, or return the list unchanged if there is none. */
export function removeItem<T>(items: readonly T[], index: number): readonly T[] {
  if (index < 0 || index >= items.length) return items;
  return [...items.slice(0, index), ...items.slice(index + 1)];
}
