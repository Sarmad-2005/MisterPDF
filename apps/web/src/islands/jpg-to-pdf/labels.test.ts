/**
 * What the island calls the options — FR-111, UI-11.
 *
 * The component cannot be tested — this project installs no DOM renderer — so what is pulled
 * out and asserted is the pairing between the values the tool accepts and the catalogue keys
 * the radio buttons render. A page size with no label beside it is a button with no words on
 * it, and nothing else in the system would notice: the catalogue's completeness type sees
 * only whether a key exists, not whether anything reaches it.
 */

import { describe, expect, it } from 'vitest';
import { ORIENTATIONS, PAGE_SIZES } from '@misterpdf/tools-client';
import { en } from '@misterpdf/core';

import { orientationLabelId, pageSizeLabelId } from '../JpgToPdfTool.js';

describe('labelling the page sizes', () => {
  it('keys each label by the size it names', () => {
    expect(pageSizeLabelId('a4')).toBe('tool.jpg-to-pdf.ui.page-size.a4');
    expect(pageSizeLabelId('fit')).toBe('tool.jpg-to-pdf.ui.page-size.fit');
  });

  it('has a label in the catalogue for every size the tool accepts', () => {
    for (const size of PAGE_SIZES) {
      expect(en[pageSizeLabelId(size)], size).toBeTruthy();
    }
  });
});

describe('labelling the orientations', () => {
  it('keys each label by the orientation it names', () => {
    expect(orientationLabelId('portrait')).toBe('tool.jpg-to-pdf.ui.orientation.portrait');
  });

  it('has a label in the catalogue for every orientation the tool accepts', () => {
    for (const orientation of ORIENTATIONS) {
      expect(en[orientationLabelId(orientation)], orientation).toBeTruthy();
    }
  });
});
