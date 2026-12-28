/**
 * The unreachable-object sweep — FR-122, FR-115.
 *
 * What matters is both halves: an orphan is gone from the *saved bytes*, which is where a
 * redaction leak would be found, and nothing the document still uses is touched.
 */

import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';

import { reachableRefs, sweepUnreachable } from './sweep.js';

const ORPHAN_TEXT = 'ORPHANED-BY-AN-EARLIER-EDIT';

async function documentWithOrphan(): Promise<PDFDocument> {
  const document = await PDFDocument.create({ updateMetadata: false });
  const page = document.addPage([200, 200]);
  page.drawText('still here', { x: 10, y: 10, font: await document.embedFont(StandardFonts.Helvetica) });
  document.setTitle('Kept title');
  // An object nothing refers to: what replacing a page's content leaves behind.
  document.context.register(document.context.flateStream(`BT (${ORPHAN_TEXT}) Tj ET`));
  document.context.register(PDFString.of(ORPHAN_TEXT));
  return document;
}

function latin1(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

describe('sweepUnreachable', () => {
  it('deletes what nothing refers to', async () => {
    const document = await documentWithOrphan();
    expect(sweepUnreachable(document)).toBe(2);
    expect(sweepUnreachable(document)).toBe(0);
  });

  it('removes the orphan from the saved bytes, not merely from the page', async () => {
    const document = await documentWithOrphan();
    // Saved without object streams or compression of the orphan string, so a textual search
    // would find it if it were written.
    const before = latin1(await document.save({ useObjectStreams: false }));
    expect(before).toContain(ORPHAN_TEXT);

    sweepUnreachable(document);
    const after = latin1(await document.save({ useObjectStreams: false }));
    expect(after).not.toContain(ORPHAN_TEXT);
  });

  it('keeps everything the document still uses', async () => {
    const document = await documentWithOrphan();
    sweepUnreachable(document);
    const reopened = await PDFDocument.load(await document.save(), { updateMetadata: false });
    expect(reopened.getPageCount()).toBe(1);
    expect(reopened.getTitle()).toBe('Kept title');
    // The font the page draws with survives, because the page reaches it.
    const resources = reopened.getPage(0).node.Resources();
    expect(resources?.lookup(PDFName.of('Font'))).toBeDefined();
  });

  it('reaches the document information dictionary, which no page refers to', async () => {
    const document = await documentWithOrphan();
    const info = document.context.trailerInfo.Info;
    expect(info).toBeDefined();
    expect([...reachableRefs(document)].some((ref) => ref === info)).toBe(true);
  });
});
