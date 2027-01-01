/**
 * Taking a file in to upload — FR-200, FR-220, FR-221, UI-02.
 *
 * `FileIntake`'s counterpart for the server tier, and the differences are all things that
 * would be false if they were shared:
 *
 *   - The notice is FR-200's disclosure that the file *is* uploaded. UI-09's claim that it is
 *     not must never appear on a route where a file leaves the device.
 *   - The format line names the formats the registry entry lists, because "PDF files only"
 *     over a Word converter is wrong, and a server-tier route is where the list is longest.
 *   - Office formats are judged by the server, by content, before the job is queued. The
 *     browser refuses only what it can already see is wrong (`acceptForUpload`).
 *
 * The limit it is given is the upload cap (FR-221), not the device's heap budget: a 40MB
 * file that a phone could hold is still one the server refuses, and saying so at the drop
 * saves the visitor the wait for an upload that would be refused at the end of it.
 */

import { formatList, type FormatId, type MaximumDocuments } from '@misterpdf/core';
import { useCallback } from 'preact/hooks';
import type { JSX } from 'preact';

import { useCatalogue } from '../catalogue.js';
import { acceptForUpload, type UploadOutcome } from './accept.js';
import { IntakeZone, pickerFilter } from './IntakeZone.js';
import type { IntakeLimits } from './validate.js';

export interface UploadIntakeProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly limits: IntakeLimits;
  readonly maximumDocuments: MaximumDocuments;
  readonly selectedBytes: number;
  readonly selectedCount: number;
  readonly onIntake: (outcome: UploadOutcome<File>) => void;
  readonly disabled?: boolean;
}

export function UploadIntake({
  acceptedFormats,
  limits,
  maximumDocuments,
  selectedBytes,
  selectedCount,
  onIntake,
  disabled = false,
}: UploadIntakeProps): JSX.Element {
  const catalogue = useCatalogue();

  const take = useCallback(
    (files: readonly File[]): void => {
      void acceptForUpload(files, {
        acceptedFormats,
        limits,
        selectedBytes,
        maximumDocuments,
        selectedCount,
      }).then(onIntake);
    },
    [acceptedFormats, limits, maximumDocuments, onIntake, selectedBytes, selectedCount],
  );

  const formats = formatList(
    catalogue,
    acceptedFormats.map((format) => catalogue[`label.format.${format}`]),
  );

  return (
    <IntakeZone
      notice="intake.upload-notice"
      heading="intake.upload.heading"
      dropPrompt="intake.upload.drop-prompt"
      browse="intake.upload.browse"
      formats={{ id: 'intake.upload.accepted-formats', params: { formats } }}
      accept={pickerFilter(acceptedFormats)}
      multiple={maximumDocuments === 'unbounded' || maximumDocuments > 1}
      disabled={disabled}
      onFiles={take}
    />
  );
}
