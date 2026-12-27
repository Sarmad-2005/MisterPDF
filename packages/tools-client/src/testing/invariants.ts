/**
 * The two proofs every client tool owes — D-13, INV-1, INV-6.
 *
 * Items 6 and 8 of the definition of done require, of **every** tool under FR-100, a test
 * that it imports nothing outside its allowance and a test that nothing about the user's
 * file leaves the device. Merge and split each had about sixty verbatim lines of it.
 * Thirty-nine tools still owe the same proof, and **a proof copied by hand is weakened by
 * hand** — a scan that someone narrowed to make their own tool pass is a scan that reports
 * success on the day it matters.
 *
 * So it is generated. `describeToolInvariants` is called once per tool and produces both
 * blocks, and a tool that is exempt from one of them has to say so at the call site where
 * review can see it.
 *
 * ## Why the import scan is a regex and not a parser
 *
 * Because the real boundary is elsewhere. `import/no-restricted-paths` and
 * `no-restricted-imports` in `eslint.config.mjs`, and the dependency-cruiser rules beside
 * them, are what actually fail CI on a forbidden import; this scan exists to state the
 * invariant where somebody reading a tool's tests will see it, and to catch the case where
 * both lint rules were switched off for a directory by an override that redefined them.
 * Approximate on purpose.
 *
 * ## Why comments are stripped before scanning
 *
 * Necessary rather than fastidious. A tool's own documentation explains that a pdf-lib
 * message can contain "the document", and a scan that read prose would call that a DOM
 * access. A test asserts that the stripping did not remove the code as well, so the scan
 * cannot pass by having nothing left to look at.
 *
 * ## Why the network check has two halves
 *
 * Each misses what the other catches. The scan finds a network call written into the tool;
 * the stubs find one made by anything the tool reaches, its engine included. Neither alone
 * is evidence.
 *
 * Test-only. Nothing outside a `*.test.ts` imports this.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * INV-1's internal-import allowance, as it currently stands.
 *
 * Two entries. The invariant is written as "core only", and `@misterpdf/archive` is the one
 * documented widening: a leaf whose own allowance is core alone, which exists because split
 * and result delivery both had to pack a ZIP and are forbidden from importing each other
 * (D-10). The closure of what a tool can reach is still the contract plus a compression
 * library — nothing that renders, nothing that is an app, nothing server-side.
 *
 * Held here rather than written per suite so that widening it is one edit in a file called
 * `invariants.ts`, which is where that argument should have to be made.
 */
const ALLOWED_INTERNAL_IMPORTS: readonly string[] = ['@misterpdf/core', '@misterpdf/archive'];

/** Internal packages no tool may name, listed so a failure says which one and why. */
const FORBIDDEN_INTERNAL_IMPORTS: readonly string[] = [
  '@misterpdf/ui',
  '@misterpdf/config',
  '@misterpdf/engines',
  '@misterpdf/web',
  '@misterpdf/api',
];

export interface ToolInvariantOptions {
  /**
   * The tool's directory under `packages/tools-client/src`, e.g. `'merge-pdf'`.
   *
   * Every non-test `.ts` file in it is scanned, so a module added beside the tool is
   * covered without anybody remembering to add it here.
   */
  readonly directory: string;
  /**
   * Sibling modules inside the package that this tool depends on, as directories under
   * `packages/tools-client/src`, e.g. `'pdf-lib'`.
   *
   * Scanned as well. An intra-package import is not an internal-package import, so INV-1
   * permits it — but a shared module that reached for `fetch` would break every tool built
   * on it at once, which makes it the more important thing to scan, not the less.
   */
  readonly shared?: readonly string[];
  /**
   * Run the tool over a document, successfully.
   *
   * Called inside the INV-6 block with the network stubbed. The caller supplies it because
   * only the tool knows what a valid run of itself looks like.
   */
  readonly run: () => Promise<unknown>;
  /**
   * Run the tool so that it refuses.
   *
   * Separate from `run` because the failure path is the one that tends to acquire a
   * reporting call — and it is the path on which a tool has something interesting to
   * report, which is exactly why FR-100 is about it too. Rejections are swallowed by the
   * generated test, so this may throw.
   */
  readonly refuse: () => Promise<unknown>;
}

/** The source with its comments removed. Approximate by design — see the heading. */
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

interface Source {
  readonly name: string;
  readonly text: string;
  readonly code: string;
}

function sourcesIn(directory: string): readonly Source[] {
  const root = join(process.cwd(), 'packages/tools-client/src', directory);
  return readdirSync(root)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => {
      const text = readFileSync(join(root, name), 'utf8');
      return { name: `${directory}/${name}`, text, code: codeOf(text) };
    });
}

/**
 * Generate the INV-1 and INV-6 blocks for one tool.
 *
 * Call it once, at the bottom of the tool's suite, beside the tests about what the tool
 * actually does.
 */
export function describeToolInvariants(options: ToolInvariantOptions): void {
  const sources = [
    ...sourcesIn(options.directory),
    ...(options.shared ?? []).flatMap((directory) => sourcesIn(directory)),
    {
      name: 'index.ts',
      text: readFileSync(join(process.cwd(), 'packages/tools-client/src/index.ts'), 'utf8'),
      code: '',
    },
  ].map((source) => ({ ...source, code: source.code === '' ? codeOf(source.text) : source.code }));

  describe(`INV-1 (${options.directory})`, () => {
    it('reads its own sources, so an empty scan cannot pass', () => {
      // Without this every assertion below is vacuously true on a mistyped directory.
      expect(sources.length).toBeGreaterThanOrEqual(2);
      expect(sources.map((source) => source.name)).toContain(
        `${options.directory}/${options.directory}.ts`,
      );
    });

    it('strips comments before scanning, and still sees the code', () => {
      // The other half of the same worry: a scan that stripped everything would also pass.
      expect(sources.some((source) => source.code.includes('export'))).toBe(true);
    });

    it.each(FORBIDDEN_INTERNAL_IMPORTS.map((name) => [name]))(
      'imports nothing from %s',
      (specifier) => {
        for (const source of sources) {
          expect(source.text, source.name).not.toContain(`from '${specifier}`);
        }
      },
    );

    it('imports no internal package outside INV-1\u2019s allowance', () => {
      for (const source of sources) {
        for (const match of source.text.matchAll(/from '(@misterpdf\/[^']+)'/g)) {
          expect(ALLOWED_INTERNAL_IMPORTS, source.name).toContain(match[1]);
        }
      }
    });

    it('reaches nothing further through the packages it is allowed besides core', () => {
      // What bounds the widening: if `packages/archive` ever acquires an import of its own,
      // it fails here rather than being noticed later.
      for (const specifier of ALLOWED_INTERNAL_IMPORTS) {
        if (specifier === '@misterpdf/core') continue;
        const directory = join(process.cwd(), 'packages', specifier.split('/')[1] ?? '', 'src');
        for (const name of readdirSync(directory).filter(
          (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
        )) {
          const text = readFileSync(join(directory, name), 'utf8');
          for (const match of text.matchAll(/from '(@misterpdf\/[^']+)'/g)) {
            expect(match[1], `${specifier}/${name}`).toBe('@misterpdf/core');
          }
        }
      }
    });

    it('climbs out of no package with a relative path', () => {
      for (const source of sources) {
        expect(source.text, source.name).not.toMatch(/from '\.\.\/\.\.\//);
      }
    });

    it('names no way of reaching the network', () => {
      for (const source of sources) {
        expect(source.code, source.name).not.toMatch(/\bfetch\s*\(/);
        expect(source.code, source.name).not.toMatch(
          /XMLHttpRequest|sendBeacon|WebSocket|EventSource/,
        );
      }
    });

    it('names no way of reaching storage or the DOM', () => {
      for (const source of sources) {
        expect(source.code, source.name).not.toMatch(
          /localStorage|sessionStorage|indexedDB|\bcaches\b/,
        );
        expect(source.code, source.name).not.toMatch(/\bwindow\.|\bnavigator\.|\bglobalThis\b/);
      }
    });
  });

  describe(`INV-6 (${options.directory})`, () => {
    const calls: string[] = [];

    beforeEach(() => {
      calls.length = 0;
      // Records and returns rather than throwing. A stub that threw would read as a
      // stronger block and is a lint error here for good reason: a literal throw in this
      // package is how an unclassified failure gets invented. Recording is all the
      // assertion needs.
      const record = (name: string) => () => {
        calls.push(name);
      };
      for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']) {
        vi.stubGlobal(name, vi.fn(record(name)));
      }
      // `vi.stubGlobal` rather than assignment: Node defines `navigator` as a getter-only
      // global, and assigning to it throws.
      vi.stubGlobal('navigator', { sendBeacon: vi.fn(record('sendBeacon')) });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('is watching something, so an empty call list means something', () => {
      // A stub nothing can reach would make every assertion below vacuous. The request
      // never leaves the stub, which is why the address is not something configurable.
      void globalThis.fetch('https://example.invalid'); // config-exempt: RFC 2606 reserved TLD, never resolves
      expect(calls).toEqual(['fetch']);
    });

    it('makes no network request while running', async () => {
      await options.run();
      expect(calls).toEqual([]);
    });

    it('makes no network request while refusing', async () => {
      await options.refuse().catch(() => undefined);
      expect(calls).toEqual([]);
    });
  });
}
