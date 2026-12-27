/**
 * The finished documents — D-9, UI-05, FR-504.
 *
 * Individually, and as a ZIP where there is more than one, which is what UI-05 requires.
 *
 * ## Parameterised over its words, not copied
 *
 * Split had its own copy of this component for one reason: `result.summary` reads "Merged
 * {count} files into one document", because it was written when merge was the only tool.
 * Split's summary is the opposite sentence — one document became {count} — and its heading
 * is plural. Everything else about the two was the same list, the same per-document
 * download and the same `blobOf`/`saveBlob`.
 *
 * So the words arrive as `StringId`s. That is applying an existing convention rather than
 * inventing one: the primary action label already travels as a `StringId` for the same
 * reason, and UI-11 holds either way because an identifier is not a sentence.
 *
 * It also means a tool with three summaries — split picks between "one became many", "one
 * became one" and "here is your archive" — chooses which it wants before rendering, where
 * only it knows the difference between delivering files and delivering an archive.
 *
 * ## Why "download all" is sometimes a ZIP and sometimes a loop
 *
 * It depends on what the tool produced, which is why `onDownloadAll` can be overridden.
 * Merge produces one document and never reaches it. Split asked to deliver `files` produces
 * several PDFs the user chose to have separately — packing them into a ZIP at the last
 * moment would be undoing their choice — so it loops over the downloads instead. A browser
 * may prompt once per file, which is why split also offers `delivery: 'archive'`.
 *
 * ## The privacy claim
 *
 * Repeated on this screen on purpose. The moment a user has a finished file is the moment
 * they wonder where it came from, and "nothing was uploaded" means most when there is
 * something to show for it.
 */

import type { OutputDocument, StringId, StringParams } from '@misterpdf/core';
import { useState } from 'preact/hooks';
import type { JSX } from 'preact';

import { useText } from '../catalogue.js';
import { blobOf, saveBlob, zipOf } from './deliver.js';

/** The words this screen uses, keyed per tool (UI-11). */
export interface ResultStrings {
  readonly heading: StringId;
  readonly summary: StringId;
  readonly download: StringId;
  readonly downloadAll: StringId;
  readonly startOver: StringId;
}

export interface ResultDeliveryProps {
  readonly documents: readonly OutputDocument[];
  readonly strings: ResultStrings;
  readonly onStartOver: () => void;
  /**
   * Values for the summary — most usefully a count.
   *
   * Which count is the tool's business: merge counts what went in, split counts what came
   * out, and a component that chose for them would be right for one of them.
   */
  readonly summaryParams?: StringParams;
  /**
   * What "download all" does, if not packing a ZIP.
   *
   * Offered only when there is more than one document either way.
   */
  readonly onDownloadAll?: (documents: readonly OutputDocument[]) => void;
}

/** `invoice-merged.pdf` becomes `invoice-merged.zip`. */
function archiveNameFor(documents: readonly OutputDocument[]): string {
  const first = documents[0]?.suggestedName ?? 'documents.pdf';
  const stem = first.includes('.') ? first.slice(0, first.lastIndexOf('.')) : first;
  return `${stem}.zip`;
}

export function ResultDelivery({
  documents,
  strings,
  onStartOver,
  summaryParams,
  onDownloadAll,
}: ResultDeliveryProps): JSX.Element {
  const t = useText();
  const [packing, setPacking] = useState(false);

  const downloadOne = (document: OutputDocument): void => {
    saveBlob(blobOf(document), document.suggestedName);
  };

  const downloadAll = (): void => {
    if (onDownloadAll !== undefined) {
      onDownloadAll(documents);
      return;
    }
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
      <h2 class="mp-result__heading">{t(strings.heading)}</h2>
      <p class="mp-result__summary">{t(strings.summary, summaryParams)}</p>

      <ul class="mp-result__list">
        {documents.map((document) => (
          <li class="mp-result__item" key={document.suggestedName}>
            <span class="mp-result__name">{document.suggestedName}</span>
            <button
              type="button"
              class="mp-button mp-button--primary"
              onClick={() => downloadOne(document)}
            >
              {t(strings.download)}
            </button>
          </li>
        ))}
      </ul>

      {documents.length > 1 ? (
        <button type="button" class="mp-button" disabled={packing} onClick={downloadAll}>
          {t(strings.downloadAll)}
        </button>
      ) : null}

      <button type="button" class="mp-button mp-button--quiet" onClick={onStartOver}>
        {t(strings.startOver)}
      </button>
    </section>
  );
}
