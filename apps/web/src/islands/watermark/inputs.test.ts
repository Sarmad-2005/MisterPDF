/**
 * Which of two dropped files is the document — FR-109, FR-220.
 *
 * `sortInputs` is this island's one decision, pulled out so it can be tested without a DOM
 * renderer, which is the convention `optionsFrom` in `SplitPdfTool` and `cropBoxFrom` in
 * `CropPdfTool` already follow.
 *
 * It matters more here than the name suggests. The watermark image travels as a second
 * `InputDocument` rather than as an option — `PlainOptions` rejects a `Uint8Array` — so the
 * island and the tool each have to work out which input is which, and they have to agree.
 * Both answer it from the format intake determined by inspecting content (FR-220), never
 * from arrival order, because a drop of two files has no order: the PDF coming first is
 * luck rather than a property of the gesture.
 */

import { describe, expect, it } from 'vitest';
import { asFileName, type FormatId } from '@misterpdf/core';
import type { AcceptedFile } from '@misterpdf/ui';

import { sortInputs, type WatermarkInputs } from '../AddWatermarkTool.js';

/** No bytes are read here, so the file only has to satisfy `ReadableFile`. */
function accepted(name: string, format: FormatId): AcceptedFile {
  const file = {
    name,
    size: 1,
    slice: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }),
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
  };
  return { file, name: asFileName(name), format, sizeBytes: file.size };
}

const NOTHING: WatermarkInputs = { document: undefined, image: undefined };

describe('sorting one intake into two roles', () => {
  it('takes a lone PDF as the document and leaves the image unset', () => {
    const pdf = accepted('contract.pdf', 'pdf');

    expect(sortInputs([pdf], NOTHING)).toEqual({ document: pdf, image: undefined });
  });

  it('takes a lone PNG as the image and leaves the document unset', () => {
    const png = accepted('logo.png', 'png');

    expect(sortInputs([png], NOTHING)).toEqual({ document: undefined, image: png });
  });

  it('takes a JPG as the image too', () => {
    const jpg = accepted('stamp.jpg', 'jpg');

    expect(sortInputs([jpg], NOTHING)).toEqual({ document: undefined, image: jpg });
  });

  it('sorts a pair dropped together', () => {
    const pdf = accepted('contract.pdf', 'pdf');
    const png = accepted('logo.png', 'png');

    expect(sortInputs([pdf, png], NOTHING)).toEqual({ document: pdf, image: png });
  });

  it('sorts the same pair dropped the other way round, which is the whole point', () => {
    const pdf = accepted('contract.pdf', 'pdf');
    const png = accepted('logo.png', 'png');

    expect(sortInputs([png, pdf], NOTHING)).toEqual({ document: pdf, image: png });
  });
});

describe('adding to what is already chosen', () => {
  it('keeps the document when only an image arrives', () => {
    const pdf = accepted('contract.pdf', 'pdf');
    const png = accepted('logo.png', 'png');

    expect(sortInputs([png], { document: pdf, image: undefined })).toEqual({
      document: pdf,
      image: png,
    });
  });

  it('keeps the image when only a document arrives', () => {
    const pdf = accepted('contract.pdf', 'pdf');
    const png = accepted('logo.png', 'png');

    expect(sortInputs([pdf], { document: undefined, image: png })).toEqual({
      document: pdf,
      image: png,
    });
  });

  it('replaces a document with a newly dropped one', () => {
    const first = accepted('old.pdf', 'pdf');
    const second = accepted('new.pdf', 'pdf');

    expect(sortInputs([second], { document: first, image: undefined }).document).toBe(second);
  });

  it('replaces an image with a newly dropped one, across formats', () => {
    const png = accepted('logo.png', 'png');
    const jpg = accepted('stamp.jpg', 'jpg');

    expect(sortInputs([jpg], { document: undefined, image: png }).image).toBe(jpg);
  });

  it('changes nothing when nothing was accepted', () => {
    const pdf = accepted('contract.pdf', 'pdf');
    const png = accepted('logo.png', 'png');
    const existing: WatermarkInputs = { document: pdf, image: png };

    expect(sortInputs([], existing)).toEqual(existing);
  });
});

describe('more files than the bound allows', () => {
  /**
   * Intake enforces `maximumDocuments` before this runs, so two is the most that should ever
   * arrive. If a third did, the first of each kind wins rather than the last — a defined
   * answer rather than whichever the loop happened to end on.
   */
  it('takes the first of each kind', () => {
    const first = accepted('first.pdf', 'pdf');
    const second = accepted('second.pdf', 'pdf');
    const png = accepted('logo.png', 'png');
    const jpg = accepted('stamp.jpg', 'jpg');

    expect(sortInputs([first, second, png, jpg], NOTHING)).toEqual({
      document: first,
      image: png,
    });
  });
});
