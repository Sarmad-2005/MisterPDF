/**
 * Taking files in — UI-02, UI-09, DC-01.
 *
 * All three routes in, because UI-02 names all three and because a visitor who does not
 * know a page accepts a paste will never try it: drag-and-drop, the file picker, and paste
 * from the clipboard. The paste listener is on the window rather than on the drop zone,
 * since a paste is not aimed at anything in particular and requiring focus first would make
 * the feature exist without being usable.
 *
 * ## What is in the document before any script runs
 *
 * DC-01 requires the route to be a complete document without client-side script execution,
 * and this component is pre-rendered into it — the heading, the notice, the explanation and
 * the control are all in the HTML a search engine and a visitor with JavaScript off both
 * receive. What that visitor cannot do is use the tool, and the sentence saying why is on
 * the route rather than here.
 *
 * It has to be. A `<noscript>` renders correctly from this component and then fails to
 * hydrate: with scripting enabled the HTML parser treats everything inside `<noscript>` as
 * raw text, so the live DOM holds one text node where this tree would put a `<p>`, and
 * Preact's hydration walks into the mismatch — "expected a DOM node of type p" on every
 * route carrying this component. The element is only correct where nothing hydrates it,
 * which is the static shell, so `[tool].astro` owns it and keys it off the registry's
 * `tier` exactly as it already does the upload notice beneath it.
 *
 * UI-09's indicator is in the same pre-rendered markup, deliberately. "Persistent" means it
 * is read before anything is chosen, not drawn once processing starts — the claim that
 * nothing is uploaded is worth least at the moment it is being demonstrated.
 *
 * ## The file input
 *
 * A real `<input type="file">`, visually hidden and labelled, rather than a button that
 * calls `click()` on a hidden one. The label is the control: it is focusable, it is
 * announced, it works from a keyboard, and the browser's own picker is the thing being
 * opened (UI-07).
 */

import type { FormatId, MaximumDocuments } from '@misterpdf/core';
import { useCallback } from 'preact/hooks';
import type { JSX } from 'preact';

import { useCatalogue } from '../catalogue.js';
import { acceptFiles, type IntakeOutcome } from './accept.js';
import { IntakeZone, pickerFilter } from './IntakeZone.js';
import type { IntakeLimits } from './validate.js';
import { intakeWordsFor } from './words.js';

export interface FileIntakeProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly limits: IntakeLimits;
  /** Bytes already selected, which the combined limit is measured against. */
  readonly selectedBytes: number;
  /** The most documents this route accepts, from its registry entry (D-6). */
  readonly maximumDocuments: MaximumDocuments;
  /** Documents already selected, which the count is measured against. */
  readonly selectedCount: number;
  readonly onIntake: (outcome: IntakeOutcome) => void;
  /** True while a run is in flight: taking more files mid-merge is a confusing offer. */
  readonly disabled?: boolean;
}

export function FileIntake({
  acceptedFormats,
  limits,
  selectedBytes,
  maximumDocuments,
  selectedCount,
  onIntake,
  disabled = false,
}: FileIntakeProps): JSX.Element {
  const words = intakeWordsFor(useCatalogue(), acceptedFormats, maximumDocuments);
  const take = useCallback(
    (files: readonly File[]): void => {
      // Deliberately not awaited: reading files is asynchronous and the handler returns at
      // once, which is what keeps the drop gesture from blocking the main thread (PR-12).
      // `acceptFiles` handles its own failures by classifying them, so there is no rejection
      // to lose.
      void acceptFiles(files, {
        acceptedFormats,
        limits,
        selectedBytes,
        maximumDocuments,
        selectedCount,
      }).then(onIntake);
    },
    [acceptedFormats, limits, maximumDocuments, onIntake, selectedBytes, selectedCount],
  );

  return (
    <IntakeZone
      // UI-09, in the pre-rendered document rather than drawn when work starts.
      notice="intake.no-upload-notice"
      heading={words.heading}
      dropPrompt={words.dropPrompt}
      browse={words.browse}
      formats={words.formats}
      accept={pickerFilter(acceptedFormats)}
      multiple={maximumDocuments === 'unbounded' || maximumDocuments > 1}
      disabled={disabled}
      onFiles={take}
    />
  );
}
