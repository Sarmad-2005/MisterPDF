/**
 * Split PDF's finished documents — FR-102, UI-05, FR-504.
 *
 * ## Why this is not `ResultDelivery` from packages/ui
 *
 * It very nearly is. `ResultDelivery` renders the same list, the same per-document download
 * and the same "download all", and it calls the same `blobOf` and `saveBlob` this does. What
 * it does not do is say the right thing: its summary is `result.summary`, which reads
 * "Merged {count} files into one document", because it was written when merge was the only
 * tool. Split's summary is the opposite sentence — one document became {count} — and its
 * heading is plural.
 *
 * Parameterising `ResultDelivery` over its string identifiers is the obvious fix and is
 * deliberately not done here: split is built standalone so that the abstraction can be
 * derived from two real implementations rather than guessed at from one.
 * `docs/duplication-report.md` records this component, what it has in common with
 * `ResultDelivery`, and the interface the shared version should have.
 *
 * ## What is genuinely reused
 *
 * `blobOf` and `saveBlob`. They are about getting bytes the browser already holds onto the
 * user's device, which is the same operation whatever produced the bytes, and `saveBlob`'s
 * object-URL discipline — create, click, revoke immediately — is INV-6 working rather than
 * presentation. Reimplementing that would be copying the one thing here that is actually
 * shared.
 *
 * `zipOf` is *not* reused, and not needed: an archive is something split's tool produces
 * when asked (`delivery: 'archive'`), so by the time documents reach this component they
 * are either several PDFs or one ZIP, and "download all" is a loop over downloads rather
 * than a second packaging step.
 */

import type { OutputDocument } from '@misterpdf/core';
import { blobOf, saveBlob, useText } from '@misterpdf/ui';
import type { JSX } from 'preact';

export interface SplitResultProps {
  readonly documents: readonly OutputDocument[];
  readonly onStartOver: () => void;
}

export function SplitResult({ documents, onStartOver }: SplitResultProps): JSX.Element {
  const t = useText();

  const download = (document: OutputDocument): void => {
    saveBlob(blobOf(document), document.suggestedName);
  };

  // One ZIP is a different sentence from several PDFs, and the user asked for one of them on
  // purpose. Telling them which they got is how they know the option took effect.
  const archived = documents.length === 1 && documents[0]?.format === 'zip';
  const summary = archived
    ? t('split.result.summary.archive', { count: documents.length })
    : t(
        documents.length === 1 ? 'split.result.summary.one' : 'split.result.summary.other',
        { count: documents.length },
      );

  return (
    <section class="mp-result" aria-live="polite">
      <h2 class="mp-result__heading">{t('split.result.heading')}</h2>
      <p class="mp-result__summary">{summary}</p>

      <ul class="mp-result__list">
        {documents.map((document) => (
          <li class="mp-result__item" key={document.suggestedName}>
            <span class="mp-result__name">{document.suggestedName}</span>
            <button
              type="button"
              class="mp-button mp-button--primary"
              onClick={() => download(document)}
            >
              {t('split.result.download')}
            </button>
          </li>
        ))}
      </ul>

      {documents.length > 1 ? (
        <button
          type="button"
          class="mp-button"
          onClick={() => {
            // A loop over the same per-document download rather than a second packaging
            // step: the pieces are already what the user asked for. A browser may prompt
            // once per file, which is why the archive option exists.
            for (const document of documents) {
              download(document);
            }
          }}
        >
          {t('split.result.download-all')}
        </button>
      ) : null}

      <button type="button" class="mp-button mp-button--quiet" onClick={onStartOver}>
        {t('split.result.start-over')}
      </button>
    </section>
  );
}
