/**
 * Documents with an outline — FR-102.
 *
 * The fixtures that are split's own. Everything that is a property of the *format* rather
 * than of this operation — a valid document, an encrypted one, a truncated one, a header
 * with nothing behind it — moved to `../pdf-lib/fixtures.ts`, because "a truncated PDF"
 * means the same thing to all forty-one tools and each one building its own is how two of
 * them come to disagree about it (D-3).
 *
 * What is left is outlines, and they stay here. pdf-lib can neither read nor write a
 * document outline, so `withOutline` builds one through the low-level object graph, in each
 * of the shapes `bookmarks.ts` has to read: a direct destination array, a named destination
 * through the old `/Dests` dictionary, a named destination through a `/Names` name tree,
 * and an `/A` action. Every one of those is a real producer's output, and a fixture that
 * only built the easy one would prove nothing about the other three.
 *
 * They belong here until a second tool reads an outline — FR-124 plausibly will — because
 * a fixture nobody else uses is a fixture that cannot drift. The same rule that moved the
 * rest out.
 *
 * Test-only, and reachable only from test files.
 */

import { PDFArray, PDFHexString, PDFName, PDFNumber, PDFDocument } from 'pdf-lib';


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
  const document = await PDFDocument.create({ updateMetadata: false });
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
  const document = await PDFDocument.create({ updateMetadata: false });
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
  const document = await PDFDocument.create({ updateMetadata: false });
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
