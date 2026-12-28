/**
 * The last resort between a misbehaving renderer and an unrendered failure — UI-10, FR-703.
 *
 * `usePageThumbnails` needs a DOM renderer and is not tested here. What is tested is the one
 * function inside it that decides what the user sees when a renderer breaks its contract,
 * because the whole value of that function is in cases nobody produces on purpose.
 */

import { describe, expect, it } from 'vitest';

import { createError, ToolErrorException } from '@misterpdf/core';

import { thumbnailFailureOf } from './thumbnails.js';

describe('reading the kind out of a rejection', () => {
  it('takes the kind a contracted renderer rejected with', () => {
    const thrown = new ToolErrorException(createError('PasswordRequired', {}));
    expect(thumbnailFailureOf(thrown)).toEqual({ kind: 'PasswordRequired', detail: {} });
  });

  it('keeps the detail, so the stage reaches the message', () => {
    // REL-03's message is only explanatory because it names the stage. Dropping the detail
    // would turn every out-of-memory failure into the same blank sentence.
    const thrown = new ToolErrorException(createError('OutOfMemory', { stage: 'process' }));
    expect(thumbnailFailureOf(thrown)).toEqual({
      kind: 'OutOfMemory',
      detail: { stage: 'process' },
    });
  });

  it('reads an exception-shaped object that is not the class', () => {
    // The case this function exists for: a renderer in its own chunk holds its own copy of
    // `ToolErrorException`, so `instanceof` across that boundary is false for a perfectly
    // good error. Structural reading is what keeps a real failure from degrading.
    const fromAnotherChunk = { error: createError('CorruptDocument', { stage: 'header' }) };
    expect(thumbnailFailureOf(fromAnotherChunk)).toEqual({
      kind: 'CorruptDocument',
      detail: { stage: 'header' },
    });
  });

  it('calls anything else ours', () => {
    expect(thumbnailFailureOf(new Error('boom')).kind).toBe('Internal');
    expect(thumbnailFailureOf('boom').kind).toBe('Internal');
    expect(thumbnailFailureOf(undefined).kind).toBe('Internal');
    expect(thumbnailFailureOf(null).kind).toBe('Internal');
  });

  it('refuses something carrying an error that is not one', () => {
    // `isToolError` is `packages/core`'s guard, so a plausible-looking shape does not pass
    // merely for having the right property name.
    expect(thumbnailFailureOf({ error: 'PasswordRequired' }).kind).toBe('Internal');
    expect(thumbnailFailureOf({ error: { kind: 'NotAKind', detail: {} } }).kind).toBe('Internal');
  });
});
