/**
 * Unlock PDF — FR-117, LEG-04.
 *
 * ## Why these run against the real engine
 *
 * Because the central assertion of this suite is that a wrong password does not open a document,
 * and a stub asserting that would be asserting its own politeness. The documents here are
 * encrypted by `protectPdf` and decrypted by `unlockPdf`, both through the real engine, so the
 * round trip is the product's own two tools meeting over a real AES-256 file.
 *
 * ## The block this suite exists for
 *
 * `does nothing that would work without the password` is not a behaviour test, it is the
 * requirement. FR-117 says the system shall not attempt password recovery or cracking, and that
 * is the sort of property which holds until somebody adds a helpful fallback — so it is asserted
 * mechanically: the engine is invoked exactly once per run, with exactly one password, whatever
 * happens. A loop, a retry, a second guess or a list would fail it.
 *
 * > FR-117, LEG-04, INV-1, INV-6, UI-04, UI-10
 */

import { describe, expect, it } from 'vitest';

import { en, ToolErrorException, type ToolError, type ToolOutput } from '@misterpdf/core';

import { headerOnly, notAPdf, numberedPdf, onePagePdf, truncatedPdf } from '../pdf-lib/fixtures.js';
import { runProtectPdf } from '../protect-pdf/protect-pdf.js';
import { ALL_PERMITTED } from '../protect-pdf/permissions.js';
import type { StructureEngineInvoke, StructureEngineLoader } from '../engines/structure/capability.js';
import { document_, inputOf, recordingContext } from '../testing/harness.js';
import { describeToolInvariants } from '../testing/invariants.js';
import { loadStructureEngineForTests } from '../testing/engines/structure.js';
import { runUnlockPdf, type UnlockPdfOptions } from './unlock-pdf.js';

const PASSWORD = 'the password the user has';
const OWNER = 'a different owner secret';

/** A document encrypted by the product's own Protect tool. */
async function protectedDocument(
  userPassword = PASSWORD,
  ownerPassword = '',
  pages = 1,
): Promise<Uint8Array> {
  const { ctx } = recordingContext();
  const output = await runProtectPdf(
    inputOf([document_(await numberedPdf(pages), 'report.pdf')]),
    { userPassword, ownerPassword, permissions: ALL_PERMITTED },
    ctx,
    loadStructureEngineForTests,
  );
  const bytes = output.documents[0]?.bytes;
  // `expect.unreachable` rather than `throw new Error`: the tools-client lint rule permits only
  // `throw new ToolErrorException(...)` in this package, and a broken fixture is not a tool
  // failure. It narrows to `never`, so the return below type-checks.
  if (bytes === undefined) expect.unreachable('fixture: protect produced nothing');
  return bytes;
}

/**
 * The test loader, wrapped so that invocations can be counted.
 *
 * Returns the arguments of every invocation as well as the count, because "one attempt" is two
 * claims: that the engine ran once, and that it was given one password. A tool that called once
 * with two `--password=` arguments would satisfy a counter and not the requirement.
 */
function countingLoader(): {
  readonly load: StructureEngineLoader;
  readonly calls: readonly (readonly string[])[];
} {
  const calls: (readonly string[])[] = [];
  const load: StructureEngineLoader = async () => {
    const invoke = await loadStructureEngineForTests();
    const counting: StructureEngineInvoke = (args, input) => {
      calls.push(args);
      return invoke(args, input);
    };
    return counting;
  };
  return { load, calls };
}

async function unlock(
  options: Partial<UnlockPdfOptions> = {},
  bytes?: Uint8Array,
  name = 'report.pdf',
): Promise<ToolOutput> {
  const { ctx } = recordingContext();
  const source = bytes ?? (await protectedDocument());
  return runUnlockPdf(
    inputOf([document_(source, name)]),
    { password: PASSWORD, ...options },
    ctx,
    loadStructureEngineForTests,
  );
}

/** Run and return the kind it refused with, or `undefined` if it did not refuse. */
async function refusal(
  options: Partial<UnlockPdfOptions> = {},
  bytes?: Uint8Array,
  name = 'report.pdf',
  format: 'pdf' | 'txt' = 'pdf',
): Promise<ToolError | undefined> {
  const { ctx } = recordingContext();
  const source = bytes ?? (await protectedDocument());
  const thrown: unknown = await runUnlockPdf(
    inputOf([document_(source, name, format)]),
    { password: PASSWORD, ...options },
    ctx,
    loadStructureEngineForTests,
  ).then(
    () => undefined,
    (error: unknown) => error,
  );
  return thrown instanceof ToolErrorException ? thrown.error : undefined;
}

describe('removes protection from a document the password opens', () => {
  it('returns one document, named after the input', async () => {
    const output = await unlock({}, await protectedDocument(PASSWORD, '', 3), 'quarterly.pdf');

    expect(output.documents).toHaveLength(1);
    const [only] = output.documents;
    expect(only?.suggestedName).toBe('quarterly-unlocked.pdf');
    expect(only?.format).toBe('pdf');
  });

  it('produces a document that opens without a password at all', async () => {
    // The whole of FR-117, read back by the one reader that refuses an encrypted file by design:
    // `PDFDocument.load` with `ignoreEncryption` off throws on anything still encrypted, which
    // is what `pdf-lib/errors.ts` relies on. If this resolves, the encryption is gone.
    const output = await unlock();
    const bytes = output.documents[0]?.bytes;
    expect(bytes).toBeDefined();
    if (bytes === undefined) return;

    const { pageWidthsOf } = await import('../pdf-lib/fixtures.js');
    await expect(pageWidthsOf(bytes)).resolves.toHaveLength(1);
  });

  it('accepts the owner password as well as the user password', async () => {
    // A PDF owner password opens the document and lifts its restrictions, so whoever holds it is
    // at least as entitled to remove the protection as whoever holds the user password.
    const document = await protectedDocument(PASSWORD, OWNER);
    await expect(unlock({ password: OWNER }, document)).resolves.toBeDefined();
    await expect(unlock({ password: PASSWORD }, document)).resolves.toBeDefined();
  });

  it('returns a copy of a document that was never protected', async () => {
    // Not a refusal. One document merges to a copy of itself for the same reason (see the
    // registry on merge's bounds), and telling somebody their file is "not encrypted" as though
    // they had erred is the wrong answer to a request they have already been granted.
    const output = await unlock({}, await onePagePdf());
    expect(output.documents).toHaveLength(1);
    expect(output.documents[0]?.bytes.length ?? 0).toBeGreaterThan(0);
  });

  it('carries a password the Protect route could not have set', async () => {
    // The engine's asymmetry, running in the forgiving direction: `--password=` is one argument
    // however it is spelled, while `--encrypt` takes its passwords positionally and the pinned engine
    // reads a leading dash as an option. A document protected elsewhere with such a password is
    // still unlockable here, which is the behaviour worth pinning.
    const awkward = '--not-an-option';
    const { ctx } = recordingContext();
    const protectedWithAwkward = await runProtectPdf(
      inputOf([document_(await onePagePdf(), 'report.pdf')]),
      { userPassword: awkward, ownerPassword: '', permissions: ALL_PERMITTED },
      ctx,
      loadStructureEngineForTests,
    ).then(
      (output) => output.documents[0]?.bytes,
      () => undefined,
    );
    // Protect refuses it, which is the documented restriction.
    expect(protectedWithAwkward).toBeUndefined();
    // And unlocking with one is nonetheless accepted rather than refused up front: the password
    // reaches the engine, and what comes back is the engine's answer about the document.
    const error = await refusal({ password: awkward }, await protectedDocument());
    expect(error?.kind).toBe('PasswordIncorrect');
  });

  it('reports the stages UI-04 asks for', async () => {
    const { ctx, progress } = recordingContext();
    await runUnlockPdf(
      inputOf([document_(await protectedDocument(), 'report.pdf')]),
      { password: PASSWORD },
      ctx,
      loadStructureEngineForTests,
    );
    expect(progress.map((report) => report.stage)).toEqual(['load', 'assemble']);
    expect(progress.every((report) => report.determinacy === 'indeterminate')).toBe(true);
  });
});

/**
 * FR-117 and LEG-04, asserted rather than promised.
 *
 * "The system shall not attempt password recovery or cracking" is the kind of property that
 * stops being true by accident, so it is checked mechanically: one invocation, one password,
 * nothing derived from a failure.
 */
describe('does nothing that would work without the password', () => {
  it('refuses a wrong password with the kind that says so, and nothing else', async () => {
    const error = await refusal({ password: 'not the password' });
    // The kind FR-117 is about. `PasswordIncorrect`, not `PasswordRequired`: a password was
    // supplied and it did not open the document, which is a different sentence to the user.
    expect(error?.kind).toBe('PasswordIncorrect');
    // No attempt count, no remaining tries, no hint. `ErrorDetail.PasswordIncorrect` is
    // `NoDetail` precisely so that there is nowhere to put one.
    expect(error?.kind === 'PasswordIncorrect' ? error.detail : undefined).toEqual({});
  });

  it('says the document is protected when no password was given', async () => {
    const error = await refusal({ password: '' });
    expect(error?.kind).toBe('PasswordRequired');
    expect(error?.kind === 'PasswordRequired' ? error.detail : undefined).toEqual({});
  });

  it('invokes the engine exactly once, with exactly one password', async () => {
    const { load, calls } = countingLoader();
    const { ctx } = recordingContext();
    await runUnlockPdf(
      inputOf([document_(await protectedDocument(), 'report.pdf')]),
      { password: PASSWORD },
      ctx,
      load,
    );

    expect(calls).toHaveLength(1);
    const passwords = (calls[0] ?? []).filter((arg) => arg.startsWith('--password='));
    expect(passwords).toEqual([`--password=${PASSWORD}`]);
  });

  it('does not try again when the password is wrong', async () => {
    // The assertion this block exists for. A retry, a fallback, a second guess or a list would
    // all show up here as a second invocation.
    const { load, calls } = countingLoader();
    const { ctx } = recordingContext();
    await runUnlockPdf(
      inputOf([document_(await protectedDocument(), 'report.pdf')]),
      { password: 'not the password' },
      ctx,
      load,
    ).catch(() => undefined);

    expect(calls).toHaveLength(1);
  });

  it('sends no password at all when it was given none', async () => {
    // The other half: a tool that quietly tried an empty password, or a common one, against a
    // document the user supplied no password for would be attempting recovery by one attempt.
    const { load, calls } = countingLoader();
    const { ctx } = recordingContext();
    await runUnlockPdf(
      inputOf([document_(await protectedDocument(), 'report.pdf')]),
      { password: '' },
      ctx,
      load,
    ).catch(() => undefined);

    expect(calls).toHaveLength(1);
    expect((calls[0] ?? []).some((arg) => arg.startsWith('--password='))).toBe(false);
  });

  it('states both of LEG-04\u2019s sentences in the catalogue', () => {
    // LEG-04: the route shall state that the user must supply the password and must be
    // authorised to remove the protection. `StringCatalogue` makes the keys compulsory; this is
    // the part the type cannot see, which is that they say what the requirement asks.
    const authorisation = en['tool.unlock-pdf.ui.authorisation'];
    expect(authorisation).toMatch(/password/i);
    expect(authorisation).toMatch(/allowed|authoris|authoriz|permission/i);

    const recovery = en['tool.unlock-pdf.ui.no-recovery'];
    expect(recovery).toMatch(/cannot be recovered/i);

    // And the page copy says it too, at length, where a search engine reads it (FR-502).
    const about = en['tool.unlock-pdf.about.body'];
    expect(about).toMatch(/allowed to do it/i);
    expect(about).toMatch(/no recovery/i);
    expect(about.split(/\s+/).length).toBeGreaterThan(80);
  });
});

describe('refuses what it cannot unlock', () => {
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

  it('refuses a second document rather than unlocking the first', async () => {
    const document = await protectedDocument();
    const { ctx } = recordingContext();
    const thrown: unknown = await runUnlockPdf(
      inputOf([document_(document, 'a.pdf'), document_(document, 'b.pdf')]),
      { password: PASSWORD },
      ctx,
      loadStructureEngineForTests,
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
      runUnlockPdf(
        inputOf([document_(await protectedDocument(), 'report.pdf')]),
        { password: PASSWORD },
        ctx,
        loadStructureEngineForTests,
      ),
    ).rejects.toThrow();
  });

  it('keeps the password out of everything it reports \u2014 INV-6, SEC-11', async () => {
    // The password is the user's own typing rather than something read out of their document, so
    // it is not what SEC-11 is about — but an error carrying it would still be a secret in a log
    // the moment anything captures one. Every `ErrorDetail` shape is numbers, booleans and
    // enumerated literals, so there is nowhere for it to go; this asserts the consequence.
    // The literal is the assertion: the test searches the reported error for this exact string, so
    // it cannot come from configuration — a configured value would make the test pass by being
    // empty, which is the one way it must not pass.
    const secret = 'hunter2-unmistakable-secret'; // config-exempt: the wrong password, asserted absent
    const error = await refusal({ password: secret });
    expect(error).toBeDefined();
    expect(JSON.stringify(error)).not.toContain(secret);
    expect(JSON.stringify(error)).not.toContain('hunter');
  });
});

describeToolInvariants({
  directory: 'unlock-pdf',
  shared: ['engines/structure'],
  run: () => unlock(),
  refuse: () => refusal({ password: 'not the password' }),
});
