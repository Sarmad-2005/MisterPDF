/**
 * Documents to split, and documents that cannot be — FR-102.
 *
 * Built rather than collected. A corpus of real PDFs would be better evidence and cannot
 * live in a repository that must not hold file content, so these are generated: each one is
 * the smallest file that exhibits exactly one property a test cares about.
 *
 * ## This is largely a copy of `../merge-pdf/fixtures.ts`, on purpose
 *
 * `pdfWithPageWidths`, `onePagePdf`, `encryptedPdf`, `notAPdf`, `emptyBytes`, `headerOnly`,
 * `truncatedPdf` and `pageWidthsOf` are the same documents merge's fixtures build, and they
 * are the same documents because "a damaged PDF" and "an encrypted PDF" are properties of
 * the format rather than of either operation. Split is built standalone so that the
 * abstraction can be derived from two real examples; `docs/duplication-report.md` records
 * this file as one of the clearest cases, because a corpus is shared by construction — it
 * is the *format* that is common, not the tool.
 *
 * ## What is new here
 *
 * Outlines. pdf-lib can neither read nor write a document outline, so `withOutline` builds
 * one through the low-level object graph, in each of the shapes `bookmarks.ts` has to read:
 * a direct destination array, a named destination through the old `/Dests` dictionary, a
 * named destination through a `/Names` name tree, and an `/A` action. Every one of those is
 * a real producer's output, and a fixture that only built the easy one would prove nothing
 * about the other three.
 */

import { PDFArray, PDFHexString, PDFName, PDFNumber, PDFDocument } from 'pdf-lib';

/**
 * A valid PDF whose pages have the given widths, each 200 points tall.
 *
 * The width is the marker, and for splitting it does more work than it does for merging: a
 * piece can be read back and its pages checked against the pages of the source, which is
 * how "pages 4 to 6" is proved to mean pages 4 to 6 rather than three pages of something.
 */
export async function pdfWithPageWidths(widths: readonly number[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (const width of widths) {
    document.addPage([width, 200]);
  }
  return document.save();
}

/**
 * A document of `count` pages whose widths are `100, 101, 102, …`.
 *
 * The convenience the range tests are written against: page *n* has width `99 + n`, so an
 * assertion reads as the page numbers a user typed.
 */
export async function numberedPdf(count: number): Promise<Uint8Array> {
  return pdfWithPageWidths(Array.from({ length: count }, (_, index) => 100 + index));
}

/** A valid single-page PDF. */
export async function onePagePdf(width = 300): Promise<Uint8Array> {
  return pdfWithPageWidths([width]);
}

/** How a destination is written. All four appear in documents people actually bring. */
export type DestinationStyle = 'array' | 'named-dests' | 'named-tree' | 'action';

/** One bookmark to build: the page it points at, one-based, and what it is called. */
export interface OutlineEntry {
  readonly page: number;
  readonly title: string;
}

/**
 * Add a top-level outline to a document — FR-102.
 *
 * pdf-lib has no outline API, so the dictionaries are written directly. The entries are
 * linked through `/First`, `/Next` and `/Prev` as the format requires, because a reader
 * that walks `/Next` is exactly what `readBookmarks` is, and a fixture that set only
 * `/First` would pass a walker that was broken.
 *
 * `style` chooses how each entry names its destination, so the same fixture exercises every
 * branch of the resolver.
 */
export async function withOutline(
  pageWidths: readonly number[],
  entries: readonly OutlineEntry[],
  style: DestinationStyle = 'array',
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (const width of pageWidths) {
    document.addPage([width, 200]);
  }

  const context = document.context;
  const pages = document.getPages();

  /**
   * `[page, /Fit]`, the ordinary explicit destination.
   *
   * `undefined` for a page the document has not got, which a caller's mistake could ask
   * for. It is not thrown over: a bare `throw` anywhere in `packages/tools-client` is a lint
   * error, deliberately, because it is how an unclassified failure gets invented — and the
   * rule covers fixtures too, which is right. An entry that cannot be pointed anywhere is
   * simply left without a destination, which is a legal outline entry and one the resolver
   * skips, so a mistaken fixture produces a failing assertion rather than a crash.
   */
  const destinationArray = (pageIndex: number): PDFArray | undefined => {
    const page = pages[pageIndex];
    if (page === undefined) return undefined;
    const array = PDFArray.withContext(context);
    array.push(page.ref);
    array.push(PDFName.of('Fit'));
    return array;
  };

  const namedDestinations: { readonly name: string; readonly destination: PDFArray }[] = [];

  const itemRefs = entries.map((entry, index) => {
    const destination = destinationArray(entry.page - 1);
    const item = context.obj({ Title: PDFHexString.fromText(entry.title) });

    if (destination !== undefined) {
      switch (style) {
        case 'array': {
          item.set(PDFName.of('Dest'), destination);
          break;
        }
        case 'named-dests':
        case 'named-tree': {
          const name = `bookmark-${index}`;
          namedDestinations.push({ name, destination });
          // A named destination is written as a string, which is what producers emit; the
          // resolver also accepts a name object.
          item.set(PDFName.of('Dest'), PDFHexString.fromText(name));
          break;
        }
        case 'action': {
          const action = context.obj({ S: 'GoTo' });
          action.set(PDFName.of('D'), destination);
          item.set(PDFName.of('A'), context.register(action));
          break;
        }
      }
    }

    return { ref: context.register(item), item };
  });

  // The `/Next` and `/Prev` chain, which is how an outline is actually traversed.
  for (const [index, entry] of itemRefs.entries()) {
    const next = itemRefs[index + 1];
    const previous = itemRefs[index - 1];
    if (next !== undefined) entry.item.set(PDFName.of('Next'), next.ref);
    if (previous !== undefined) entry.item.set(PDFName.of('Prev'), previous.ref);
  }

  if (style === 'named-dests' && namedDestinations.length > 0) {
    // The older flat form: a `/Dests` dictionary in the catalogue.
    const dests = context.obj({});
    for (const { name, destination } of namedDestinations) {
      dests.set(PDFName.of(name), destination);
    }
    document.catalog.set(PDFName.of('Dests'), context.register(dests));
  }

  if (style === 'named-tree' && namedDestinations.length > 0) {
    // The current form: a name tree under `/Names`. Built with a `/Kids` level, because a
    // flat root is the case a naive reader happens to handle.
    const pairs = PDFArray.withContext(context);
    for (const { name, destination } of namedDestinations) {
      pairs.push(PDFHexString.fromText(name));
      pairs.push(destination);
    }
    const leaf = context.obj({});
    leaf.set(PDFName.of('Names'), pairs);
    const kids = PDFArray.withContext(context);
    kids.push(context.register(leaf));
    const root = context.obj({});
    root.set(PDFName.of('Kids'), kids);
    const names = context.obj({});
    names.set(PDFName.of('Dests'), context.register(root));
    document.catalog.set(PDFName.of('Names'), context.register(names));
  }

  if (itemRefs.length > 0) {
    const first = itemRefs[0];
    const last = itemRefs[itemRefs.length - 1];
    if (first !== undefined && last !== undefined) {
      const outlines = context.obj({ Type: 'Outlines' });
      outlines.set(PDFName.of('First'), first.ref);
      outlines.set(PDFName.of('Last'), last.ref);
      outlines.set(PDFName.of('Count'), PDFNumber.of(itemRefs.length));
      document.catalog.set(PDFName.of('Outlines'), context.register(outlines));
    }
  }

  return document.save();
}

/**
 * An outline whose entries point nowhere resolvable.
 *
 * A bookmark with no `/Dest` and no `/A` at all, which is legal — an entry may be a pure
 * heading over its children — and which `readBookmarks` has to skip rather than count.
 */
export async function withUnresolvableOutline(pageCount: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (let index = 0; index < pageCount; index += 1) {
    document.addPage([100 + index, 200]);
  }
  const context = document.context;
  const item = context.obj({ Title: PDFHexString.fromText('Goes nowhere') });
  const ref = context.register(item);
  const outlines = context.obj({ Type: 'Outlines' });
  outlines.set(PDFName.of('First'), ref);
  outlines.set(PDFName.of('Last'), ref);
  document.catalog.set(PDFName.of('Outlines'), context.register(outlines));
  return document.save();
}

/**
 * An outline whose `/Next` chain points back at itself.
 *
 * Malformed, and the reason `readBookmarks` keeps a set of visited references: a walker
 * without one runs until the tab dies, which on a phone is the failure mode PR-12 exists to
 * prevent.
 */
export async function withCyclicOutline(pageCount: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (let index = 0; index < pageCount; index += 1) {
    document.addPage([100 + index, 200]);
  }
  const context = document.context;
  const firstPage = document.getPages()[0];

  const item = context.obj({ Title: PDFHexString.fromText('Loops') });
  if (firstPage !== undefined) {
    const destination = PDFArray.withContext(context);
    destination.push(firstPage.ref);
    destination.push(PDFName.of('Fit'));
    item.set(PDFName.of('Dest'), destination);
  }
  const ref = context.register(item);
  // Its own successor.
  item.set(PDFName.of('Next'), ref);

  const outlines = context.obj({ Type: 'Outlines' });
  outlines.set(PDFName.of('First'), ref);
  outlines.set(PDFName.of('Last'), ref);
  document.catalog.set(PDFName.of('Outlines'), context.register(outlines));
  return document.save();
}

/**
 * A PDF that declares itself encrypted — FR-117, LEG-04.
 *
 * A copy of merge's fixture, which builds the `/Encrypt` trailer entry directly because
 * pdf-lib cannot encrypt. `PDFDocument.load` decides a document is encrypted by looking that
 * entry up, which is the same check it performs on a document protected by a real
 * implementation, so the tool refuses on the strength of the declaration and never attempts
 * the cipher.
 */
export async function encryptedPdf(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage([200, 200]);
  const encryptionDictionary = document.context.obj({
    Filter: 'Standard',
    V: 1,
    R: 2,
    P: -1,
    O: PDFHexString.of('0'.repeat(64)),
    U: PDFHexString.of('0'.repeat(64)),
  });
  document.context.trailerInfo.Encrypt = document.context.register(encryptionDictionary);
  return document.save();
}

/** Bytes that are not a PDF at all: no header, nothing to parse. */
export function notAPdf(): Uint8Array {
  return new TextEncoder().encode('this file is not a pdf and has no header');
}

/** No bytes whatsoever, which intake should stop and the tool must survive anyway. */
export function emptyBytes(): Uint8Array {
  return new Uint8Array(0);
}

/**
 * A PDF header with nothing usable behind it.
 *
 * Passes a header check, loads without error, and fails when its page tree is walked. Split
 * meets this on `getPageCount` rather than on a copy, which is earlier than merge meets it
 * and classified the same way.
 */
export function headerOnly(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.7\n');
}

/**
 * A valid PDF cut short.
 *
 * The common real-world damage: an interrupted download or a copy that stopped. The
 * cross-reference table still describes objects that are no longer there.
 */
export async function truncatedPdf(fraction = 0.6): Promise<Uint8Array> {
  const complete = await pdfWithPageWidths([200, 300, 400]);
  return complete.slice(0, Math.floor(complete.length * fraction));
}

/** Read a result back, as a reader would, to check what it actually contains. */
export async function pageWidthsOf(bytes: Uint8Array): Promise<number[]> {
  const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
  return document.getPages().map((page) => Math.round(page.getSize().width));
}
