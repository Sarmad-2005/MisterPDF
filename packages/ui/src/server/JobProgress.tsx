/**
 * Where a server job has got to — UI-04, FR-222, FR-224.
 *
 * Indeterminate throughout, honestly: the server reports a stage and a queue position, not
 * a fraction, and a bar that pretends to know how far a LibreOffice conversion has got is a
 * bar that sits at 90% for a minute. What is specific is the sentence, and the one stage
 * that names the operation is the tool's own (`tool.<id>.ui.progress.stage.process`).
 */

import { toolUiStringId, type RegisteredToolId, type StringId, type StringParams } from '@misterpdf/core';
import type { JSX } from 'preact';

import { useText } from '../catalogue.js';
import type { JobStage } from './job.js';

export interface JobProgressProps {
  readonly tool: RegisteredToolId;
  /** `undefined` before the first stage is reported, which is the instant of pressing start. */
  readonly stage: JobStage | undefined;
  readonly onCancel: () => void;
}

/** The sentence for a stage. Exported for the test, which has no DOM. */
export function jobStageText(
  tool: RegisteredToolId,
  stage: JobStage | undefined,
): { readonly id: StringId; readonly params?: StringParams } {
  switch (stage?.stage) {
    case undefined:
    case 'upload':
      return { id: 'job.stage.upload' };
    case 'queued':
      if (stage.position === 0) return { id: 'job.stage.queued.none' };
      return stage.position === 1
        ? { id: 'job.stage.queued.one' }
        : { id: 'job.stage.queued.other', params: { position: stage.position } };
    case 'convert':
      return { id: toolUiStringId(tool, 'progress.stage.process') };
    case 'download':
      return { id: 'job.stage.download' };
  }
}

export function JobProgress({ tool, stage, onCancel }: JobProgressProps): JSX.Element {
  const t = useText();
  const text = jobStageText(tool, stage);
  return (
    <section class="mp-progress" aria-live="polite" aria-busy="true">
      <p class="mp-progress__stage">{t(text.id, text.params)}</p>
      <progress class="mp-progress__bar" />
      <button type="button" class="mp-button mp-button--quiet" onClick={onCancel}>
        {t('action.cancel')}
      </button>
    </section>
  );
}
