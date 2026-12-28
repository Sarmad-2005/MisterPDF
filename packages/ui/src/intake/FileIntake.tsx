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

import {
  extensionFor,
  mediaTypeFor,
  type FormatId,
  type MaximumDocuments,
} from '@misterpdf/core';
import { useCallback, useEffect, useState } from 'preact/hooks';
import type { JSX, TargetedDragEvent, TargetedEvent } from 'preact';

import { useText } from '../catalogue.js';
import { acceptFiles, type IntakeOutcome } from './accept.js';
import type { IntakeLimits } from './validate.js';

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
  const t = useText();
  const [dragging, setDragging] = useState(false);

  const take = useCallback(
    (files: readonly File[]): void => {
      if (disabled || files.length === 0) return;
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
    [acceptedFormats, disabled, limits, maximumDocuments, onIntake, selectedBytes, selectedCount],
  );

  // UI-02: paste. Bound to the window, because a paste has no target.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      // Only once there is something to take: calling this on every paste would swallow
      // ordinary text pasted into some future field on the page.
      event.preventDefault();
      take(files);
    };
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
    };
  }, [take]);

  const onDrop = (event: TargetedDragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);
    take([...(event.dataTransfer?.files ?? [])]);
  };

  const onDragOver = (event: TargetedDragEvent<HTMLDivElement>): void => {
    // Without this the browser navigates to the dropped file, which replaces the page with
    // the user's own document and looks exactly like an upload.
    event.preventDefault();
    setDragging(true);
  };

  const onSelected = (event: TargetedEvent<HTMLInputElement>): void => {
    take([...(event.currentTarget.files ?? [])]);
    // Cleared so that choosing the same file twice in a row fires a change event the second
    // time. Without it, removing a file and re-picking it does nothing.
    event.currentTarget.value = '';
  };

  // The picker's filter, from the formats the registry says this route accepts (UI-02).
  // Both spellings per format, because a file picker matches on either and operating
  // systems disagree about which one a file has: the extension is what the name carries and
  // the media type is what the system claims about it. Neither is trusted afterwards —
  // FR-220 requires content inspection, which is `sniffFormat` — so being wrong here costs a
  // file greyed out in a dialog, not an accepted file of the wrong kind.
  const accept = acceptedFormats
    .flatMap((format) => [extensionFor(format), mediaTypeFor(format)])
    .join(',');

  return (
    <section class="mp-intake">
      <h2 class="mp-intake__heading">{t('intake.heading')}</h2>

      {/* UI-09, in the pre-rendered document rather than drawn when work starts. */}
      <p class="mp-intake__privacy">{t('intake.no-upload-notice')}</p>

      <div
        class={dragging ? 'mp-intake__zone mp-intake__zone--over' : 'mp-intake__zone'}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onDragEnter={onDragOver}
        onDragLeave={() => setDragging(false)}
      >
        <p class="mp-intake__prompt">{t('intake.drop-prompt')}</p>

        <label class="mp-button mp-button--primary" for="mp-intake-input">
          {t('intake.browse')}
        </label>
        {/*
          A single-document route offers a single-file picker. The attribute is the courtesy
          and `checkSelectionCount` is the enforcement: a drop and a paste both bypass the
          picker entirely (UI-02), so the bound cannot live in the markup alone (D-6).
        */}
        <input
          id="mp-intake-input"
          class="mp-visually-hidden"
          type="file"
          multiple={maximumDocuments === 'unbounded' || maximumDocuments > 1}
          accept={accept}
          disabled={disabled}
          onChange={onSelected}
        />

        <p class="mp-intake__hint">{t('intake.paste-hint')}</p>
        <p class="mp-intake__formats">{t('intake.accepted-formats')}</p>
      </div>
    </section>
  );
}
