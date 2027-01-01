/**
 * A PDF's metadata read from its object graph, by qpdf, for the FR-800 to FR-802 suites.
 *
 * The SRS is explicit that the evidence for "this output carries no metadata its input did
 * not" must come from the object graph and never from the serialized bytes: metadata sits
 * inside compressed object streams, so a textual search finds nothing whether or not the
 * entry is there. qpdf's JSON view resolves every object, compressed or not, so what it
 * reports is what a reader of the document would find.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { launch, type Launcher } from '../process/launcher.js';
import { withWorkspace } from '../process/workspace.js';

export interface MetadataGraph {
  /** The trailer's entries, by name. */
  readonly trailerKeys: readonly string[];
  /** The information dictionary, its values in qpdf's JSON form (`u:` for text). */
  readonly info: Readonly<Record<string, unknown>> | undefined;
  /** Whether the catalog names an XMP packet. */
  readonly catalogHasMetadata: boolean;
  /** Whether any object in the document is an XMP stream, referenced or not. */
  readonly anyXmpStream: boolean;
  /** Whether any page names an XMP packet of its own. */
  readonly anyPageMetadata: boolean;
  /**
   * The fonts the document uses, by `/BaseFont`, without the six-letter prefix a subset
   * carries (`ABCDEF+Carlito` is `Carlito`), sorted and each once. Which fonts a converter
   * actually drew with, whatever the document asked for.
   */
  readonly fonts: readonly string[];
}

type Dictionary = Readonly<Record<string, unknown>>;
const isDictionary = (value: unknown): value is Dictionary =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read a document's metadata with qpdf, through the launcher the suite is testing with. */
export function metadataGraph(
  launcher: Launcher,
  qpdf: string,
  workRoot: string,
  document: Uint8Array,
): Promise<MetadataGraph> {
  return withWorkspace(workRoot, async (directory) => {
    await writeFile(path.join(directory, 'document.pdf'), document);
    // To a file: standard output is kept only to its first 64KB, and a scanned page is more.
    const result = await launch(launcher, {
      executable: qpdf,
      args: ['document.pdf', 'dump.json', '--json-output=2', '--json-stream-data=none'],
      cwd: directory,
      timeoutMs: 60_000,
      signal: new AbortController().signal,
    });
    if (result.exitCode !== 0 && result.exitCode !== 3) throw new Error(`qpdf --json-output exited ${String(result.exitCode)}`);
    const parsed: unknown = JSON.parse(await readFile(path.join(directory, 'dump.json'), 'utf8'));
    const section = isDictionary(parsed) ? parsed['qpdf'] : undefined;
    const objects = Array.isArray(section) ? (section as readonly unknown[])[1] : undefined;
    if (!isDictionary(objects)) throw new Error('not a qpdf JSON dump');
    const valueOf = (key: unknown): Dictionary | undefined => {
      const object = typeof key === 'string' ? objects[key === 'trailer' ? key : `obj:${key}`] : undefined;
      const value = isDictionary(object) ? object['value'] : undefined;
      return isDictionary(value) ? value : undefined;
    };
    const streamDictionary = (object: unknown): Dictionary | undefined => {
      const stream = isDictionary(object) ? object['stream'] : undefined;
      const dictionary = isDictionary(stream) ? stream['dict'] : undefined;
      return isDictionary(dictionary) ? dictionary : undefined;
    };
    const trailer = valueOf('trailer') ?? {};
    const catalog = valueOf(trailer['/Root']) ?? {};
    const pages = Object.values(objects).filter((object) => {
      const value = isDictionary(object) ? object['value'] : undefined;
      return isDictionary(value) && value['/Type'] === '/Page';
    });
    return {
      trailerKeys: Object.keys(trailer).sort(),
      info: valueOf(trailer['/Info']),
      catalogHasMetadata: '/Metadata' in catalog,
      anyXmpStream: Object.values(objects).some((object) => streamDictionary(object)?.['/Type'] === '/Metadata'),
      anyPageMetadata: pages.some((page) => isDictionary(page) && isDictionary(page['value']) && '/Metadata' in page['value']),
      fonts: [
        ...new Set(
          Object.values(objects).flatMap((object) => {
            const value = isDictionary(object) ? object['value'] : undefined;
            const base = isDictionary(value) && value['/Type'] === '/Font' ? value['/BaseFont'] : undefined;
            return typeof base === 'string' ? [base.replace(/^\/([A-Z]{6}\+)?/, '')] : [];
          }),
        ),
      ].sort(),
    };
  });
}
