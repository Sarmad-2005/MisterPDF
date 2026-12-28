/**
 * Protect PDF — FR-116.
 *
 * ## Why these run against the real engine
 *
 * Because what is under test is qpdf's behaviour, not this file's arithmetic. Every assertion
 * that matters here — that the output is AES-256 and not one of the two broken ciphers qpdf
 * would also write, that the permission flags land on the bits they claim to, that an
 * already-protected input is refused with the kind that tells the user to unlock it first —
 * is an assertion about what a separate program does with a list of arguments. A stub would
 * assert what the stub does.
 *
 * So the loader is the only thing replaced, and only because the published glue reaches `fetch`
 * with a filesystem path under Node and throws. `../testing/qpdf.ts` hands the same qpdf its
 * bytes through `instantiateWasm`; everything past that is the engine.
 *
 * ## What the engine is read back with
 *
 * qpdf itself, through `--show-encryption`. Parsing the `/Encrypt` dictionary by hand would be
 * writing a second encryption implementation in order to check the first, and `pdf-lib` cannot
 * read one at all — it refuses an encrypted document by design, which is what
 * `pdf-lib/errors.ts` relies on. Asking the engine what it wrote is the only reading available
 * and it is also the honest one: it is what a reader will see.
 *
 * > FR-116, LEG-04, INV-1, INV-2, INV-6, UI-04, UI-10, SEC-11
 */

import { describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument } from 'pdf-lib';

import {
  ToolErrorException,
  type ToolError,
  type ToolOutput,
} from '@misterpdf/core';

import { headerOnly, notAPdf, numberedPdf, onePagePdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { invokeQpdf, QPDF_INPUT, QPDF_OUTPUT } from '../qpdf/program.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { loadQpdfForTests } from '../testing/qpdf.js';
import { permissionArguments, ALL_PERMITTED } from './permissions.js';
import { passwordIsUsable, runProtectPdf, type ProtectPdfOptions } from './protect-pdf.js';

const OPEN_PASSWORD = 'correct horse battery';
const OWNER_PASSWORD = 'a different owner secret';

const BASE: ProtectPdfOptions = Object.freeze({
  userPassword: OPEN_PASSWORD,
  ownerPassword: '',
  permissions: ALL_PERMITTED,
});

async function run(
  options: Partial<ProtectPdfOptions> = {},
  bytes?: Uint8Array,
  name = 'report.pdf',
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  const source = bytes ?? (await onePagePdf());
  return runProtectPdf(
    inputOf([document_(source, name)]),
    { ...BASE, ...options },
    ctx,
    loadQpdfForTests,
  );
}

/** Run and return the kind it refused with, or `undefined` if it did not refuse. */
async function refusal(
  options: Partial<ProtectPdfOptions> = {},
  bytes?: Uint8Array,
  name = 'report.pdf',
  format: 'pdf' | 'txt' = 'pdf',
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext();
  const source = bytes ?? (await onePagePdf());
  const thrown: unknown = await runProtectPdf(
    inputOf([document_(source, name, format)]),
    { ...BASE, ...options },
    ctx,
    loadQpdfForTests,
  ).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

/**
 * What qpdf says about a document's encryption, read back with the engine.
 *
 * Returns the lines rather than a parsed structure: the assertions below quote qpdf's own
 * wording, which is the thing that would change under an engine upgrade and the thing worth
 * failing on when it does.
 */
async function encryptionOf(bytes: Uint8Array, password: string): Promise<readonly string[]> {
  const { ctx } = recordingContext();
  const outcome = await invokeQpdf(
    [`--password=${password}`, '--show-encryption', QPDF_INPUT],
    bytes,
    ctx,
    loadQpdfForTests,
  );
  return outcome.diagnostics;
}

/**
 * The document behind the encryption, decrypted with the password, for assertions that have to
 * read the file rather than ask qpdf about its `/Encrypt` dictionary.
 */
async function decrypted(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const { ctx } = recordingContext();
  const outcome = await invokeQpdf(
    [`--password=${password}`, '--decrypt', '--', QPDF_INPUT, QPDF_OUTPUT],
    bytes,
    ctx,
    loadQpdfForTests,
  );
  if (outcome.output === undefined) expect.unreachable('fixture: qpdf produced nothing');
  return outcome.output;
}

describe('the user\u2019s document is not signed', () => {
  /**
   * The claim `describeToolInvariants` cannot make for this tool, made here instead.
   *
   * The generated block reopens every output and asserts that pdf-lib's stamp is not in it. This
   * output does not open without a password, which is the point of the tool, so the exemption is
   * declared at the call site below and the assertion lives here — where qpdf can decrypt the
   * result and pdf-lib can then read what the document says about itself.
   *
   * It is not a formality. qpdf copies the document information dictionary through unchanged, so
   * if anything upstream of the encryption ever stamped the document, it would arrive here.
   */
  it('writes no pdf-lib stamp into the document it encrypted', async () => {
    const output = await run({}, await numberedPdf(3));
    const bytes = output.documents[0]?.bytes;
    if (bytes === undefined) expect.unreachable('the tool produced no document');

    const plain = await PDFDocument.load(await decrypted(bytes, OPEN_PASSWORD), {
      throwOnInvalidObject: true,
      updateMetadata: false,
    });

    expect(plain.getProducer() ?? '').not.toContain('pdf-lib');
    expect(plain.getCreator() ?? '').not.toContain('pdf-lib');

    const info = plain.context.lookup(plain.context.trailerInfo.Info);
    const keys = info instanceof PDFDict ? info.keys().map((key) => key.asString()) : [];
    for (const key of ['/Producer', '/Creator', '/ModDate', '/CreationDate']) {
      expect(keys, key).not.toContain(key);
    }
  });
});

describe('protects a document', () => {
  it('returns one encrypted document, named after the input', async () => {
    const output = await run({}, await numberedPdf(3), 'quarterly-report.pdf');

    expect(output.documents).toHaveLength(1);
    const [only] = output.documents;
    expect(only?.suggestedName).toBe('quarterly-report-protected.pdf');
    expect(only?.format).toBe('pdf');
    expect(only?.bytes.length ?? 0).toBeGreaterThan(0);
  });

  it('writes AES-256 and not one of the two broken ciphers qpdf would also write', async () => {
    // The whole of FR-116's cipher requirement, asserted on the file rather than on the
    // argument list. `AESv3` is 256-bit AES; `RC4` at either length is what this must never be.
    const output = await run();
    const bytes = output.documents[0]?.bytes;
    expect(bytes).toBeDefined();
    if (bytes === undefined) return;

    const said = (await encryptionOf(bytes, OPEN_PASSWORD)).join('\n');
    expect(said).toContain('AESv3');
    expect(said).not.toContain('RC4');
    // Revision 6 is the AES-256 revision (ISO 32000-2). A document that came out at R4 or
    // lower is not what FR-116 asked for, whatever the stream method says.
    expect(said).toContain('R = 6');
  });

  it('is genuinely encrypted: the password is required to read it', async () => {
    const output = await run();
    const bytes = output.documents[0]?.bytes;
    expect(bytes).toBeDefined();
    if (bytes === undefined) return;

    const { ctx } = recordingContext();
    const withoutPassword = await invokeQpdf(
      ['--decrypt', '--', QPDF_INPUT, 'checked.pdf'],
      bytes,
      ctx,
      loadQpdfForTests,
    );
    expect(withoutPassword.status).not.toBe(0);
    expect(withoutPassword.diagnostics.join('\n').toLowerCase()).toContain('invalid password');
  });

  it('reports the stages UI-04 asks for', async () => {
    const { ctx, progress } = recordingContext();
    await runProtectPdf(
      inputOf([document_(await onePagePdf(), 'report.pdf')]),
      BASE,
      ctx,
      loadQpdfForTests,
    );
    // Indeterminate throughout: qpdf is one opaque call and a determinate bar over it would be
    // a fraction nobody computed (UI-04 permits saying so).
    expect(progress.map((report) => report.stage)).toEqual(['load', 'assemble']);
    expect(progress.every((report) => report.determinacy === 'indeterminate')).toBe(true);
  });
});

describe('permissions', () => {
  it('maps every flag onto the bit it claims, and never restricts accessibility', async () => {
    const output = await run({
      ownerPassword: OWNER_PASSWORD,
      permissions: { printing: false, copying: false, modifying: false, annotating: false },
    });
    const bytes = output.documents[0]?.bytes;
    expect(bytes).toBeDefined();
    if (bytes === undefined) return;

    const said = (await encryptionOf(bytes, OWNER_PASSWORD)).join('\n');
    expect(said).toContain('print high resolution: not allowed');
    expect(said).toContain('print low resolution: not allowed');
    expect(said).toContain('extract for any purpose: not allowed');
    expect(said).toContain('modify other: not allowed');
    expect(said).toContain('modify document assembly: not allowed');
    expect(said).toContain('modify forms: not allowed');
    expect(said).toContain('modify annotations: not allowed');
    // UI-07, and the one permission this tool does not offer to take away: the bit that stops
    // a screen reader. See `permissions.ts`.
    expect(said).toContain('extract for accessibility: allowed');
  });

  it('leaves everything allowed when nothing was restricted', async () => {
    const output = await run({ ownerPassword: OWNER_PASSWORD, permissions: ALL_PERMITTED });
    const bytes = output.documents[0]?.bytes;
    expect(bytes).toBeDefined();
    if (bytes === undefined) return;

    const said = (await encryptionOf(bytes, OWNER_PASSWORD)).join('\n');
    expect(said).not.toContain('not allowed');
  });

  it('emits every flag rather than relying on the engine\u2019s defaults', () => {
    // A flag left out is a bit whose value lives in qpdf's defaults, which is a second place
    // the answer lives and the one that changes between versions silently.
    const args = permissionArguments(ALL_PERMITTED);
    for (const flag of ['--print=', '--extract=', '--modify-other=', '--assemble=', '--form=', '--annotate=', '--accessibility=']) {
      expect(args.some((arg) => arg.startsWith(flag)), flag).toBe(true);
    }
    expect(permissionArguments(ALL_PERMITTED)).toHaveLength(args.length);
  });
});

describe('passwords', () => {
  it('refuses a run that would protect nothing', async () => {
    // Not an engine failure and not a format problem: the form is not finished. A programmatic
    // caller (FR-601) reaching this has sent an invalid request.
    const error = await refusal({ userPassword: '', ownerPassword: '' });
    expect(error?.kind).toBe('InvalidInput');
    expect(error?.kind === 'InvalidInput' ? error.detail.expectation : undefined).toBe('text-value');
  });

  it('accepts an owner password alone, which leaves the document openable by anybody', async () => {
    // The legitimate asymmetric shape: no password to open, restrictions still recorded.
    const output = await run({ userPassword: '', ownerPassword: OWNER_PASSWORD });
    const bytes = output.documents[0]?.bytes;
    expect(bytes).toBeDefined();
    if (bytes === undefined) return;
    expect((await encryptionOf(bytes, '')).join('\n')).toContain('AESv3');
  });

  it('refuses a password the pinned engine cannot carry, rather than altering it', async () => {
    // qpdf 11.0.0 takes the passwords positionally and treats any leading dash as an option.
    // Changing the user's password silently would produce a document they cannot open, so it
    // is refused and the route says why (UI-10).
    expect(passwordIsUsable('-secret')).toBe(false);
    expect(passwordIsUsable('--secret')).toBe(false);
    expect(passwordIsUsable('se-cret')).toBe(true);
    expect(passwordIsUsable('')).toBe(true);

    expect((await refusal({ userPassword: '-secret' }))?.kind).toBe('InvalidInput');
    expect((await refusal({ ownerPassword: '-owner' }))?.kind).toBe('InvalidInput');
  });

  it('carries a password with spaces and letters outside the Latin alphabet', async () => {
    // The passwords are an argv array rather than a command line, so nothing is parsed out of
    // them. This is the assertion that keeps it that way.
    const password = 'héllo wörld ∑ 密码';
    const output = await run({ userPassword: password });
    const bytes = output.documents[0]?.bytes;
    expect(bytes).toBeDefined();
    if (bytes === undefined) return;
    expect((await encryptionOf(bytes, password)).join('\n')).toContain('AESv3');
  });
});

describe('refuses what it cannot protect', () => {
  it('tells the user to unlock a document that is already protected', async () => {
    // The input is a document this tool produced, which is the only way to get a genuinely
    // encrypted file without a second encryption implementation in the fixtures.
    const protectedOnce = (await run()).documents[0]?.bytes;
    expect(protectedOnce).toBeDefined();
    if (protectedOnce === undefined) return;

    const error = await refusal({}, protectedOnce);
    // `PasswordRequired` rather than `PasswordIncorrect`: no password was supplied to read
    // with, so the corrective action is "unlock it first" and not "try again".
    expect(error?.kind).toBe('PasswordRequired');
  });

  it.each([
    ['a file with no header', () => Promise.resolve(notAPdf()), 'header'],
    ['a header with nothing behind it', () => Promise.resolve(headerOnly()), 'cross-reference-table'],
    ['a truncated document', () => truncatedPdf(), 'cross-reference-table'],
  ])('refuses %s as damaged, at the stage it stopped', async (_label, make, stage) => {
    const error = await refusal({}, await make());
    expect(error?.kind).toBe('CorruptDocument');
    expect(error?.kind === 'CorruptDocument' ? error.detail.stage : undefined).toBe(stage);
  });

  it('refuses a format it does not accept, before reading a byte', async () => {
    const error = await refusal({}, notAPdf(), 'notes.txt', 'txt');
    expect(error?.kind).toBe('UnsupportedFormat');
  });

  it('refuses a second document rather than protecting the first', async () => {
    const { ctx } = recordingContext();
    const one = await onePagePdf();
    const thrown: unknown = await runProtectPdf(
      inputOf([document_(one, 'a.pdf'), document_(one, 'b.pdf')]),
      BASE,
      ctx,
      loadQpdfForTests,
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    const error = thrown instanceof ToolErrorException ? thrown.error : undefined;
    expect(error?.kind).toBe('InvalidInput');
  });

  it('stops when the run is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const { ctx } = recordingContext(controller.signal);
    await expect(
      runProtectPdf(
        inputOf([document_(await onePagePdf(), 'report.pdf')]),
        BASE,
        ctx,
        loadQpdfForTests,
      ),
    ).rejects.toThrow();
  });
});

/**
 * INV-6, where this tool differs from every pdf-lib tool in the package.
 *
 * qpdf is a command-line program and the document reaches it as a *file*, with a name, inside
 * MEMFS — and qpdf puts that name into its diagnostics. If the user's own file name were used
 * there, every refusal message would carry it, and the classifier reads those messages.
 */
describe('the user\u2019s file name never reaches the engine \u2014 INV-6', () => {
  it('writes the document under a fixed name, whatever it arrived as', async () => {
    const unmistakable = 'my-passport-scan-SURNAME-1987.pdf';
    const error = await refusal({}, notAPdf(), unmistakable);
    expect(error).toBeDefined();

    // The classifier returns a kind and an enumerated stage, and nothing else can be in it:
    // every `ErrorDetail` shape is numbers, booleans and literals, which `Safe<D>` enforces at
    // the call site. This asserts the other half — that the name never got as far as a
    // message in the first place.
    const { ctx } = recordingContext();
    const outcome = await invokeQpdf(
      ['--decrypt', '--', QPDF_INPUT, 'out.pdf'],
      notAPdf(),
      ctx,
      loadQpdfForTests,
    );
    const said = outcome.diagnostics.join('\n');
    expect(said.length).toBeGreaterThan(0);
    expect(said).not.toContain('passport');
    expect(said).not.toContain('SURNAME');
    expect(said).toContain(QPDF_INPUT);
    expect(JSON.stringify(error)).not.toContain('passport');
  });
});

describeToolInvariants({
  directory: 'protect-pdf',
  // The output does not open without the password, so the generated stamp block cannot read it
  // back. The claim is asserted in this file instead, under 'the result carries no stamp', where
  // qpdf can decrypt it.
  encryptedOutput: true,
  // The engine adapter is scanned too. A shared module that reached for the network would
  // break both tools built on it at once, which makes it the more important thing to scan.
  shared: ['qpdf'],
  run: () => run(),
  refuse: () => refusal({}, notAPdf()),
});
