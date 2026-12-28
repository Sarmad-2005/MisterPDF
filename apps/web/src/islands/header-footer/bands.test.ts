/**
 * What the island hands the tool — FR-110.
 *
 * `bandsFrom` is this island's one decision: two switches, two text boxes and two placements
 * become the list the tool draws. The component around it is not tested, because this project
 * installs no DOM renderer; the decision is pulled out so that it can be, which is the
 * convention `optionsFrom`, `cropBoxFrom` and `sortInputs` already follow.
 *
 * The property that matters is that the list is never one the tool refuses. The tool requires
 * one or two bands and the island's button is disabled when there are none, which are two
 * statements of the same rule — and the one that would hurt is the island sending an empty
 * list, because the person would press a button that appears to work and get their file back
 * unchanged.
 */

import { describe, expect, it } from 'vitest';
import { BAND_BOUNDS } from '@misterpdf/tools-client';
import type { OverlayPlacement } from '@misterpdf/core';

import { bandsFrom, tokenHintId, type BandDraft } from '../AddHeaderFooterTool.js';

const TOP: OverlayPlacement = Object.freeze({
  anchor: 'top-centre',
  offsetXPt: 0,
  offsetYPt: -36,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

const BOTTOM: OverlayPlacement = Object.freeze({ ...TOP, anchor: 'bottom-centre', offsetYPt: 36 });

function draft(patch: Partial<BandDraft> = {}): BandDraft {
  return { enabled: true, template: 'x', placement: BOTTOM, fontSizePt: 10, ...patch };
}

describe('deciding which bands to send', () => {
  it('sends a band that is switched on and has text', () => {
    expect(bandsFrom([draft({ template: 'Report', placement: TOP })])).toEqual([
      { template: 'Report', placement: TOP, fontSizePt: 10 },
    ]);
  });

  it('leaves out a band that is switched off, even with text in its box', () => {
    // Switching a footer off does not clear what was typed in it, so that switching it back on
    // does not make somebody retype their line. The band is simply not sent.
    expect(bandsFrom([draft({ enabled: false, template: 'Report' })])).toEqual([]);
  });

  it('leaves out a band that is switched on but empty', () => {
    expect(bandsFrom([draft({ template: '' })])).toEqual([]);
  });

  it('leaves out a band holding only spaces', () => {
    // An empty draw costs a content stream and shows nothing, so it is not a band.
    expect(bandsFrom([draft({ template: '   ' })])).toEqual([]);
  });

  it('keeps text the user padded on purpose, rather than trimming it', () => {
    // The trim decides whether to send; it does not edit. A leading space is how somebody
    // nudges a left-anchored footer, and silently removing it would move their text.
    expect(bandsFrom([draft({ template: ' Report ' })])[0]?.template).toBe(' Report ');
  });

  it('sends both bands in the order they were given', () => {
    const bands = bandsFrom([
      draft({ template: 'Top', placement: TOP }),
      draft({ template: 'Bottom', placement: BOTTOM }),
    ]);
    expect(bands.map((band) => band.template)).toEqual(['Top', 'Bottom']);
  });

  it('sends the footer alone when the header is off, without a gap in the list', () => {
    const bands = bandsFrom([
      draft({ enabled: false, template: 'Top', placement: TOP }),
      draft({ template: 'Bottom', placement: BOTTOM }),
    ]);
    expect(bands).toEqual([{ template: 'Bottom', placement: BOTTOM, fontSizePt: 10 }]);
  });

  it('never produces more bands than the tool accepts', () => {
    const bands = bandsFrom([
      draft({ template: 'Top', placement: TOP }),
      draft({ template: 'Bottom', placement: BOTTOM }),
    ]);
    expect(bands.length).toBeLessThanOrEqual(BAND_BOUNDS.max);
    expect(bands.length).toBeGreaterThanOrEqual(BAND_BOUNDS.min);
  });

  it('produces nothing the tool would refuse, or nothing at all', () => {
    // The two states the button distinguishes. An empty list is the disabled button; anything
    // else is within the tool's bounds.
    const none = bandsFrom([draft({ enabled: false }), draft({ enabled: false })]);
    expect(none).toEqual([]);
  });
});

describe('the token help', () => {
  it('keys each hint by the token it offers', () => {
    expect(tokenHintId('n')).toBe('tool.add-header-footer.ui.tokens.n');
    expect(tokenHintId('date')).toBe('tool.add-header-footer.ui.tokens.date');
  });
});
