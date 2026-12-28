/**
 * What a failed render tells the user — UI-10, FR-703, REL-03.
 *
 * The renderer itself needs a browser and is not tested here. What is tested is the one
 * decision inside it that can be made wrongly without anything failing: which kind from the
 * taxonomy a given failure becomes. Get it wrong and a user with a password-protected file
 * is told the fault is ours, which is the exact complaint `classifyDocumentFailure` exists
 * to prevent on the pdf-lib side — and that one is tested by driving the real library, which
 * is not available to this one.
 *
 * These cases pin the pdf.js exception *names*. That is the brittle part by construction:
 * the names are the only discriminator that survives a chunk boundary, and a pdf.js upgrade
 * that renames one silently degrades every real failure to `Internal`. This file is meant
 * to fail on that upgrade.
 */

import { describe, expect, it } from 'vitest';

import { classifyRenderFailure } from './render.js';

/** An error as it arrives from the engine's chunk: the right name, a plain `Error`. */
function engineError(name: string, message = 'whatever the library said'): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

describe('classifying a failed render', () => {
  it('reads an encrypted document as needing a password', () => {
    // FR-117, LEG-04. The corrective action exists — unlock it first — so `Internal` would
    // be telling the user the fault is ours about the commonest real failure there is.
    expect(classifyRenderFailure(engineError('PasswordException'))).toEqual({
      kind: 'PasswordRequired',
      detail: {},
    });
  });

  it('reads an unacceptable structure as a damaged document', () => {
    // Intake established the format by content inspection (FR-220), so a file reaching the
    // renderer and being refused is damaged rather than the wrong kind of file.
    expect(classifyRenderFailure(engineError('InvalidPDFException'))).toEqual({
      kind: 'CorruptDocument',
      detail: { stage: 'cross-reference-table' },
    });
  });

  it('reads missing data as a damaged document', () => {
    expect(classifyRenderFailure(engineError('MissingPDFException'))).toEqual({
      kind: 'CorruptDocument',
      detail: { stage: 'cross-reference-table' },
    });
    expect(classifyRenderFailure(engineError('UnexpectedResponseException'))).toEqual({
      kind: 'CorruptDocument',
      detail: { stage: 'cross-reference-table' },
    });
  });

  it('reads a failed allocation as running out of memory, at the drawing stage', () => {
    // REL-03: a client-side operation that exhausts memory gets an explanatory message, and
    // the stage is what makes it explanatory. A 500-page document on a mid-range phone is the
    // case this is for, not a theoretical one (HW-02).
    expect(classifyRenderFailure(new RangeError('Array buffer allocation failed'))).toEqual({
      kind: 'OutOfMemory',
      detail: { stage: 'process' },
    });
  });

  it('classifies a failed allocation before it looks at the name', () => {
    // A `RangeError` has a name too, and if the name branch ran first a renamed allocation
    // failure would land in `Internal` and lose REL-03's message.
    const starved = new RangeError('out of memory');
    starved.name = 'InvalidPDFException';
    expect(classifyRenderFailure(starved).kind).toBe('OutOfMemory');
  });

  it('calls an unrecognised failure ours, rather than guessing', () => {
    // FR-703 would rather count an unclassified failure honestly than file it under
    // something plausible, and the grid is not the place to invent a corrective action for a
    // failure nobody has classified.
    expect(classifyRenderFailure(engineError('SomethingNew')).kind).toBe('Internal');
    expect(classifyRenderFailure(new Error('plain')).kind).toBe('Internal');
  });

  it('survives being thrown something that is not an error at all', () => {
    expect(classifyRenderFailure('a string').kind).toBe('Internal');
    expect(classifyRenderFailure(undefined).kind).toBe('Internal');
    expect(classifyRenderFailure(null).kind).toBe('Internal');
    expect(classifyRenderFailure({ name: 'PasswordException' }).kind).toBe('Internal');
  });

  it('carries no part of the engine message into the error', () => {
    // SEC-11 and FR-720. pdf.js interpolates document detail into its messages, so the test
    // is that none of it survives: every detail below is an enumerated literal, which is what
    // `Safe<D>` enforces at the type level and this asserts at runtime.
    const leaky = engineError('InvalidPDFException', 'object 42 at offset 919: /Secret (ACME)');
    const classified = classifyRenderFailure(leaky);
    expect(JSON.stringify(classified)).not.toContain('ACME');
    expect(JSON.stringify(classified)).not.toContain('919');
  });
});
