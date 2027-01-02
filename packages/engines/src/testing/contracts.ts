/**
 * What every implementation of a capability must do, as a suite each one is run against.
 *
 * One suite per interface, run against the fake unconditionally and against the real
 * adapter wherever its program is installed. That is what makes the fake worth testing
 * against: a property a caller relies on that the fake has and the real adapter lacks would
 * fail here, on any machine that has the program, rather than in production.
 *
 * Only behaviour every implementation shares is here. What a fake cannot do — read a
 * scanned word — and what only a real engine can get wrong — its command line — are in
 * the adapter's own test file.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  OFFICE_FORMATS,
  supportsConversion,
  type Conversion,
  type DocumentConverter,
} from '../capabilities/document-converter.js';
import type { EngineCall, EngineOutcome } from '../capabilities/engine.js';
import type { HtmlRenderer, RenderRequest } from '../capabilities/html-renderer.js';
import { ECHO_PROGRAM, SCRATCH_INPUT, SCRATCH_OUTPUT, type JobSandbox } from '../capabilities/job-sandbox.js';

import type { OcrEngine, Recognition } from '../capabilities/ocr-engine.js';
import { ALL_PERMISSIONS, type PdfStructureTool } from '../capabilities/pdf-structure-tool.js';
import {
  COMPOUND_FILE,
  ENCRYPTED_MARKER_PDF,
  isPdf,
  isZip,
  NOT_A_DOCUMENT,
  onePagePdf,
  PNG_SIGNATURE_ONLY,
} from './fixtures.js';

/** Generous: the real adapters start a program per call, and a cold LibreOffice is slow. */
const CALL_TIMEOUT_MS = 120_000;

const live = (): EngineCall => ({ signal: new AbortController().signal });

const cancelled = (): EngineCall => {
  const controller = new AbortController();
  controller.abort();
  return { signal: controller.signal };
};

/** The value of a completed outcome, failing the test with the whole outcome otherwise. */
export function valueOf<T>(outcome: EngineOutcome<T>): T {
  expect(outcome.status, JSON.stringify(outcome)).toBe('completed');
  if (outcome.status !== 'completed') throw new Error('not completed');
  return outcome.value;
}

/** The error kind of a failed outcome, or the status if it did not fail. */
const kindOf = (outcome: EngineOutcome<unknown>): string =>
  outcome.status === 'failed' ? outcome.error.kind : outcome.status;

interface ContractOptions {
  /** Real adapters are slower; their calls get a longer per-test timeout. */
  readonly slow?: boolean;
  /** Set when the suite should be collected but skipped — the program is absent. */
  readonly skipped: boolean;
}

// ---------------------------------------------------------------------------------------

export function describePdfStructureContract(
  make: () => PdfStructureTool,
  options: ContractOptions,
): void {
  const timeout = options.slow === true ? CALL_TIMEOUT_MS : undefined;
  describe.skipIf(options.skipped)('the PdfStructureTool contract', () => {
    const encrypted = async (openPassword: string): Promise<Uint8Array> =>
      valueOf(
        await make().encrypt(
          {
            document: onePagePdf('protected'),
            openPassword,
            permissionsPassword: 'owner secret',
            permissions: ALL_PERMISSIONS,
          },
          live(),
        ),
      );

    it('encrypts a document into one that needs its password, and decrypts it with that password', async () => {
      const locked = await encrypted('open sesame');
      expect(isPdf(locked)).toBe(true);
      expect(kindOf(await make().decrypt({ document: locked, password: '' }, live()))).toBe('PasswordRequired');
      expect(kindOf(await make().decrypt({ document: locked, password: 'not it' }, live()))).toBe(
        'PasswordIncorrect',
      );
      expect(isPdf(valueOf(await make().decrypt({ document: locked, password: 'open sesame' }, live())))).toBe(true);
    }, timeout);

    it('lifts restrictions with the permissions password too', async () => {
      const locked = await encrypted('open sesame');
      expect(isPdf(valueOf(await make().decrypt({ document: locked, password: 'owner secret' }, live())))).toBe(true);
    }, timeout);

    it('will not encrypt a document that is already encrypted', async () => {
      const locked = await encrypted('first');
      const again = await make().encrypt(
        { document: locked, openPassword: 'second', permissionsPassword: 'second owner', permissions: ALL_PERMISSIONS },
        live(),
      );
      expect(kindOf(again)).toBe('PasswordRequired');
    }, timeout);

    it.each([
      ['an empty permissions password', '', 'open'],
      ['a line break in the permissions password', 'owner\nsecret', 'open'],
      ['a line break in the open password', 'owner', 'open\nsesame'],
    ])('refuses %s as invalid input, before any engine runs', async (_case, permissionsPassword, openPassword) => {
      const outcome = await make().encrypt(
        { document: onePagePdf('x'), openPassword, permissionsPassword, permissions: ALL_PERMISSIONS },
        live(),
      );
      expect(outcome).toEqual({
        status: 'failed',
        error: { kind: 'InvalidInput', detail: { expectation: 'text-value' } },
      });
    });

    it('linearizes and repairs a sound document into a PDF', async () => {
      expect(isPdf(valueOf(await make().linearize({ document: onePagePdf('fast') }, live())))).toBe(true);
      expect(isPdf(valueOf(await make().repair({ document: onePagePdf('sound') }, live())))).toBe(true);
    }, timeout);

    it('reports bytes that are not a PDF as a corrupt document, not as an engine failure', async () => {
      expect(kindOf(await make().repair({ document: NOT_A_DOCUMENT }, live()))).toBe('CorruptDocument');
      expect(kindOf(await make().linearize({ document: NOT_A_DOCUMENT }, live()))).toBe('CorruptDocument');
    }, timeout);

    it('does nothing for a caller that has already cancelled, and says so', async () => {
      expect(await make().repair({ document: onePagePdf('x') }, cancelled())).toEqual({ status: 'aborted' });
    });
  });
}

// ---------------------------------------------------------------------------------------

/** A direction this converter does not offer, if there is one. */
function missingDirection(converter: DocumentConverter): Conversion | undefined {
  const every = OFFICE_FORMATS.flatMap((format): Conversion[] => [
    { from: format, to: 'pdf' },
    { from: 'pdf', to: format },
  ]);
  return every.find(
    (candidate) =>
      !converter.conversions.some((offered) => offered.from === candidate.from && offered.to === candidate.to),
  );
}

export function describeDocumentConverterContract(
  make: () => DocumentConverter,
  options: ContractOptions,
): void {
  const timeout = options.slow === true ? CALL_TIMEOUT_MS : undefined;
  describe.skipIf(options.skipped)('the DocumentConverter contract', () => {
    it('offers only directions to or from PDF, or HTML to Word, and at least one', () => {
      const { conversions } = make();
      expect(conversions.length).toBeGreaterThan(0);
      // HTML to Word is PDF to Word's second half (FR-201): the layout reader reflows the PDF.
      for (const conversion of conversions) {
        if (conversion.from !== 'html') expect([conversion.from, conversion.to]).toContain('pdf');
        else expect(conversion.to).toBe('docx');
      }
    });

    it('converts plain text to a PDF', async () => {
      const outcome = await make().convert(
        { document: new TextEncoder().encode('quarterly figures\nsecond line\n'), conversion: { from: 'txt', to: 'pdf' } },
        live(),
      );
      expect(isPdf(valueOf(outcome))).toBe(true);
    }, timeout);

    it('converts a PDF to a Word document, which is a ZIP', async () => {
      const outcome = await make().convert(
        { document: onePagePdf('to word'), conversion: { from: 'pdf', to: 'docx' } },
        live(),
      );
      expect(isZip(valueOf(outcome))).toBe(true);
    }, timeout);

    it('refuses a direction it does not offer as an unsupported format', async () => {
      const converter = make();
      const missing = missingDirection(converter);
      if (missing === undefined) return;
      const outcome = await converter.convert({ document: onePagePdf('x'), conversion: missing }, live());
      expect(kindOf(outcome)).toBe('UnsupportedFormat');
    });

    it('refuses an encrypted PDF and a password-protected Office file as needing a password', async () => {
      const converter = make();
      const cases = [
        { document: ENCRYPTED_MARKER_PDF, conversion: { from: 'pdf', to: 'docx' } },
        { document: COMPOUND_FILE, conversion: { from: 'docx', to: 'pdf' } },
      ] as const;
      // Only the directions this converter offers: an unoffered one is refused for that first.
      const offered = cases.filter((request) => supportsConversion(converter, request.conversion));
      expect(offered.length).toBeGreaterThan(0);
      for (const request of offered) expect(kindOf(await converter.convert(request, live()))).toBe('PasswordRequired');
    });

    it('does nothing for a caller that has already cancelled, and says so', async () => {
      const outcome = await make().convert(
        { document: new TextEncoder().encode('x'), conversion: { from: 'txt', to: 'pdf' } },
        cancelled(),
      );
      expect(outcome).toEqual({ status: 'aborted' });
    });
  });
}

// ---------------------------------------------------------------------------------------

/** Every box in a recognition lies on the page. */
function boxesOnPage(recognition: Recognition): boolean {
  const boxes = recognition.paragraphs.flatMap((paragraph) => [
    paragraph.box,
    ...paragraph.lines.flatMap((line) => [line.box, ...line.words.map((word) => word.box)]),
  ]);
  return boxes.every(
    (box) =>
      box.leftFraction >= 0 &&
      box.bottomFraction >= 0 &&
      box.widthFraction >= 0 &&
      box.heightFraction >= 0 &&
      box.leftFraction + box.widthFraction <= 1 + 1e-9 &&
      box.bottomFraction + box.heightFraction <= 1 + 1e-9,
  );
}

export function describeOcrEngineContract(
  make: () => OcrEngine,
  page: () => Uint8Array,
  options: ContractOptions,
): void {
  const timeout = options.slow === true ? CALL_TIMEOUT_MS : undefined;
  describe.skipIf(options.skipped)('the OcrEngine contract', () => {
    it('offers at least one language', () => {
      expect(make().languages.length).toBeGreaterThan(0);
    });

    it('reads a page into text whose layout lies on the page and agrees with the text', async () => {
      const engine = make();
      const [language = 'english'] = engine.languages;
      const recognition = valueOf(await engine.recognize({ image: page(), format: 'png', languages: [language] }, live()));
      expect(recognition.widthPx).toBeGreaterThan(0);
      expect(recognition.heightPx).toBeGreaterThan(0);
      expect(recognition.paragraphs.length).toBeGreaterThan(0);
      expect(boxesOnPage(recognition)).toBe(true);
      expect(recognition.text).toBe(recognition.paragraphs.map((paragraph) => paragraph.text).join('\n\n'));
      for (const word of recognition.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))) {
        expect(word.confidence).toBeGreaterThanOrEqual(0);
        expect(word.confidence).toBeLessThanOrEqual(1);
      }
    }, timeout);

    it('refuses a request naming no language as invalid input', async () => {
      const outcome = await make().recognize({ image: page(), format: 'png', languages: [] }, live());
      expect(kindOf(outcome)).toBe('InvalidInput');
    });

    it('refuses bytes that are not the declared picture format', async () => {
      const outcome = await make().recognize({ image: NOT_A_DOCUMENT, format: 'png', languages: ['english'] }, live());
      expect(outcome).toEqual({
        status: 'failed',
        error: { kind: 'UnsupportedFormat', detail: { detected: 'unknown', accepted: ['png', 'jpg'] } },
      });
    });

    it('reports a picture with the right signature that cannot be decoded as corrupt', async () => {
      const engine = make();
      const [language = 'english'] = engine.languages;
      const outcome = await engine.recognize({ image: PNG_SIGNATURE_ONLY, format: 'png', languages: [language] }, live());
      expect(kindOf(outcome)).toBe('CorruptDocument');
    }, timeout);

    it('does nothing for a caller that has already cancelled, and says so', async () => {
      const outcome = await make().recognize({ image: page(), format: 'png', languages: ['english'] }, cancelled());
      expect(outcome).toEqual({ status: 'aborted' });
    });

    it('reports each page of a text layer as it is finished, in order, and all of them by the end (FR-208)', async () => {
      const engine = make();
      const [language = 'english'] = engine.languages;
      const reported: { done: number; total: number }[] = [];
      let resolved = false;
      const outcome = await engine.textLayer(
        { pages: [1, 2, 3].map(() => ({ image: page(), format: 'png' as const, dotsPerInch: 300 })), languages: [language] },
        { signal: new AbortController().signal, onProgress: (progress) => {
          expect(resolved).toBe(false);
          reported.push({ ...progress });
        } },
      );
      resolved = true;
      expect(outcome.status).toBe('completed');
      expect(reported.map(({ total }) => total)).toEqual(reported.map(() => 3));
      expect(reported.map(({ done }) => done)).toEqual([1, 2, 3]);
    }, timeout);
  });
}

// ---------------------------------------------------------------------------------------

const renderOf = (source: RenderRequest['source']): RenderRequest => ({
  source,
  pageSize: 'a4',
  orientation: 'portrait',
  backgrounds: false,
});

/**
 * `make` must build a renderer with an empty allowlist: the refusals below are what an
 * address meets when nothing has been permitted.
 */
export function describeHtmlRendererContract(make: () => HtmlRenderer, options: ContractOptions): void {
  const timeout = options.slow === true ? CALL_TIMEOUT_MS : undefined;
  describe.skipIf(options.skipped)('the HtmlRenderer contract', () => {
    it('renders pasted markup to a PDF', async () => {
      const outcome = await make().render(renderOf({ kind: 'markup', html: '<p>contract</p>' }), live());
      expect(isPdf(valueOf(outcome))).toBe(true);
    }, timeout);

    it.each([
      ['a host not on the allowlist', 'https://example.com/'], // config-exempt: SEC-06 contract case, an address asserted refused before any fetch
      ['a cloud metadata address', 'http://169.254.169.254/latest/meta-data/'], // config-exempt: SEC-06 contract case, an address asserted refused before any fetch
      ['loopback', 'http://127.0.0.1:8080/'], // config-exempt: SEC-06 contract case, an address asserted refused before any fetch
      ['loopback by name', 'http://localhost/'], // config-exempt: SEC-06 contract case, an address asserted refused before any fetch
      ['a private address', 'http://10.0.0.1/'], // config-exempt: SEC-06 contract case, an address asserted refused before any fetch
      ['a local file', 'file:///etc/passwd'],
      ['something that is not an address', 'not an address'],
    ])('refuses %s before fetching anything (SEC-06)', async (_case, url) => {
      const outcome = await make().render(renderOf({ kind: 'address', url }), live());
      expect(outcome).toEqual({
        status: 'failed',
        error: { kind: 'InvalidInput', detail: { expectation: 'web-address' } },
      });
    });

    it('does nothing for a caller that has already cancelled, and says so', async () => {
      const outcome = await make().render(renderOf({ kind: 'markup', html: '<p>x</p>' }), cancelled());
      expect(outcome).toEqual({ status: 'aborted' });
    });
  });
}

// ---------------------------------------------------------------------------------------

/**
 * What every `JobSandbox` must do — the part of the contract a fake can honour. What only
 * a real sandbox can show (no network, not root, read-only, limits, reaping) is asserted
 * against the real adapter in `sandbox/container.test.ts`.
 */
export function describeJobSandboxContract(make: () => JobSandbox, options: ContractOptions): void {
  const timeout = options.slow === true ? CALL_TIMEOUT_MS : undefined;
  describe.skipIf(options.skipped)('the JobSandbox contract', () => {
    const scratchWith = (bytes: Uint8Array): string => {
      const scratch = mkdtempSync(path.join(tmpdir(), 'engines-sandbox-contract-'));
      writeFileSync(path.join(scratch, SCRATCH_INPUT), bytes);
      return scratch;
    };

    it('runs the echo program, which leaves the input in the output unchanged', async () => {
      const bytes = onePagePdf('sandbox contract');
      const scratch = scratchWith(bytes);
      try {
        valueOf(await make().run({ scratch, program: ECHO_PROGRAM }, live()));
        expect(new Uint8Array(readFileSync(path.join(scratch, SCRATCH_OUTPUT)))).toEqual(bytes);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }, timeout);

    it('does nothing for a caller that has already cancelled, and says so', async () => {
      const scratch = scratchWith(NOT_A_DOCUMENT);
      try {
        expect(await make().run({ scratch, program: ECHO_PROGRAM }, cancelled())).toEqual({ status: 'aborted' });
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    });
  });
}
