/**
 * The finished documents — UI-05.
 *
 * Individually, and as a ZIP where there is more than one, which is what UI-05 requires.
 * Merge produces exactly one document and will never reach the archive path; it is built
 * and tested anyway, because UI-05 is a requirement rather than a prediction about which
 * tool needs it, and because `fflate` is imported inside `zipOf` so a route that never
 * takes that path never downloads it (PR-03).
 *
 * The privacy claim is repeated here on purpose. The moment a user has a finished file is
 * the moment they wonder where it came from, and "nothing was uploaded" means most when
 * there is something to show for it.
 */

import type { OutputDocument } from '@misterpdf/core';
import { useState } from 'preact/hooks';
import type { JSX } from 'preact';

import { useText } from '../catalogue.js';
import { blobOf, saveBlob, zipOf } from './deliver.js';

export interface ResultDeliveryProps {
  readonly documents: readonly OutputDocument[];
  readonly onStartOver: () => void;
  /** How many inputs produced this, for the summary. */
  readonly inputCount: number;
}

/** `invoice-merged.pdf` becomes `invoice-merged.zip`. */
function archiveNameFor(documents: readonly OutputDocument[]): string {
  const first = documents[0]?.suggestedName ?? 'documents.pdf';
  const stem = first.includes('.') ? first.slice(0, first.lastIndexOf('.')) : first;
  return `${stem}.zip`;
}

export function ResultDelivery({ documents, onStartOver, inputCount }: ResultDeliveryProps): JSX.Element {
  const t = useText();
  const [packing, setPacking] = useState(false);

  const downloadOne = (document: OutputDocument): void => {
    saveBlob(blobOf(document), document.suggestedName);
  };

  const downloadAll = (): void => {
    setPacking(true);
    void zipOf(documents)
      .then((blob) => {
        saveBlob(blob, archiveNameFor(documents));
      })
      .finally(() => {
        setPacking(false);
      });
  };

  return (
    <section class="mp-result" aria-live="polite">
      <h2 class="mp-result__heading">{t('result.heading')}</h2>
      <p class="mp-result__summary">{t('result.summary', { count: inputCount })}</p>

      <ul class="mp-result__list">
        {documents.map((document) => (
          <li class="mp-result__item" key={document.suggestedName}>
            <span class="mp-result__name">{document.suggestedName}</span>
            <button
              type="button"
              class="mp-button mp-button--primary"
              onClick={() => downloadOne(document)}
            >
              {t('result.download')}
            </button>
          </li>
        ))}
      </ul>

      {documents.length > 1 ? (
        <button type="button" class="mp-button" disabled={packing} onClick={downloadAll}>
          {t('result.download-all')}
        </button>
      ) : null}

      <button type="button" class="mp-button mp-button--quiet" onClick={onStartOver}>
        {t('result.start-over')}
      </button>
    </section>
  );
}
