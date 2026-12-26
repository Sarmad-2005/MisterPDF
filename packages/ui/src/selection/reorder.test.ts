/**
 * Reordering — FR-101.
 *
 * One implementation behind both the drag and the keyboard controls, so these are the
 * assertions for both. The out-of-range cases matter more than they look: a drop outside the
 * list and a move-up on the first row are gestures that mean nothing, and the right answer
 * to a gesture that means nothing is to change nothing.
 */

import { describe, expect, it } from 'vitest';

import { moveItem, removeItem } from './reorder.js';

const list = ['a', 'b', 'c', 'd'] as const;

describe('moveItem', () => {
  it.each([
    [0, 2, ['b', 'c', 'a', 'd']],
    [2, 0, ['c', 'a', 'b', 'd']],
    [3, 0, ['d', 'a', 'b', 'c']],
    [0, 3, ['b', 'c', 'd', 'a']],
    [1, 2, ['a', 'c', 'b', 'd']],
  ])('moves %i to %i', (from, to, expected) => {
    expect(moveItem(list, from, to)).toEqual(expected);
  });

  it('returns the same list when nothing moves', () => {
    expect(moveItem(list, 1, 1)).toBe(list);
  });

  it.each([
    [-1, 1],
    [4, 1],
    [1, -1],
    [1, 4],
    [0, -1],
  ])('ignores an out-of-range move from %i to %i', (from, to) => {
    expect(moveItem(list, from, to)).toBe(list);
  });

  it('does not modify the list it was given', () => {
    const original = [...list];
    moveItem(original, 0, 3);
    expect(original).toEqual([...list]);
  });

  it('handles a list of one', () => {
    expect(moveItem(['only'], 0, 0)).toEqual(['only']);
    expect(moveItem(['only'], 0, 1)).toEqual(['only']);
  });
});

describe('removeItem', () => {
  it('removes the item at the index', () => {
    expect(removeItem(list, 0)).toEqual(['b', 'c', 'd']);
    expect(removeItem(list, 3)).toEqual(['a', 'b', 'c']);
    expect(removeItem(list, 1)).toEqual(['a', 'c', 'd']);
  });

  it.each([[-1], [4], [99]])('ignores an out-of-range index %i', (index) => {
    expect(removeItem(list, index)).toBe(list);
  });

  it('empties a list of one', () => {
    expect(removeItem(['only'], 0)).toEqual([]);
  });
});
