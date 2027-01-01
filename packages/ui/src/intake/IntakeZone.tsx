/**
 * The drop zone, the picker and the paste listener — UI-02, UI-07, UI-09, FR-200.
 *
 * Shared by the two kinds of intake: `FileIntake`, which keeps files on the device, and
 * `UploadIntake`, which hands them to the server tier. What differs between them is what they
 * judge and what they say — the notice above all, because UI-09's "not uploaded" and FR-200's
 * "uploaded" must each appear only where they are true. The mechanics of taking a file in do
 * not differ, so they are here once.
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
  type StringId,
  type StringParams,
} from '@misterpdf/core';
import { useEffect, useState } from 'preact/hooks';
import type { JSX, TargetedDragEvent, TargetedEvent } from 'preact';

import { useText } from '../catalogue.js';

export interface IntakeZoneProps {
  readonly notice: StringId;
  readonly heading: StringId;
  readonly dropPrompt: StringId;
  readonly browse: StringId;
  readonly formats: { readonly id: StringId; readonly params?: StringParams };
  /** The picker's filter. See `pickerFilter`. */
  readonly accept: string;
  /**
   * A single-document route offers a single-file picker. The attribute is the courtesy and
   * `checkSelectionCount` is the enforcement: a drop and a paste both bypass the picker
   * entirely (UI-02), so the bound cannot live in the markup alone (D-6).
   */
  readonly multiple: boolean;
  readonly disabled: boolean;
  readonly onFiles: (files: readonly File[]) => void;
}

/**
 * The picker's filter, from the formats the registry says a route accepts (UI-02).
 *
 * Both spellings per format, because a file picker matches on either and operating systems
 * disagree about which one a file has: the extension is what the name carries and the media
 * type is what the system claims about it. Neither is trusted afterwards — FR-220 requires
 * content inspection — so being wrong here costs a file greyed out in a dialog, not an
 * accepted file of the wrong kind.
 */
export function pickerFilter(formats: readonly FormatId[]): string {
  return formats.flatMap((format) => [extensionFor(format), mediaTypeFor(format)]).join(',');
}

export function IntakeZone({
  notice,
  heading,
  dropPrompt,
  browse,
  formats,
  accept,
  multiple,
  disabled,
  onFiles,
}: IntakeZoneProps): JSX.Element {
  const t = useText();
  const [dragging, setDragging] = useState(false);

  const take = (files: readonly File[]): void => {
    if (disabled || files.length === 0) return;
    onFiles(files);
  };

  // UI-02: paste. Bound to the window, because a paste has no target.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0 || disabled) return;
      // Only once there is something to take: calling this on every paste would swallow
      // ordinary text pasted into some future field on the page.
      event.preventDefault();
      onFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
    };
  }, [disabled, onFiles]);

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

  return (
    <section class="mp-intake">
      <h2 class="mp-intake__heading">{t(heading)}</h2>

      <p class="mp-intake__privacy">{t(notice)}</p>

      <div
        class={dragging ? 'mp-intake__zone mp-intake__zone--over' : 'mp-intake__zone'}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onDragEnter={onDragOver}
        onDragLeave={() => setDragging(false)}
      >
        <p class="mp-intake__prompt">{t(dropPrompt)}</p>

        <label class="mp-button mp-button--primary" for="mp-intake-input">
          {t(browse)}
        </label>
        <input
          id="mp-intake-input"
          class="mp-visually-hidden"
          type="file"
          multiple={multiple}
          accept={accept}
          disabled={disabled}
          onChange={onSelected}
        />

        <p class="mp-intake__hint">{t('intake.paste-hint')}</p>
        <p class="mp-intake__formats">{t(formats.id, formats.params)}</p>
      </div>
    </section>
  );
}
