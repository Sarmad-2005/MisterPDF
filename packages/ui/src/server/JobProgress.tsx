/**
 * Where a server job has got to — UI-04, FR-208, FR-222, FR-224.
 *
 * Indeterminate unless the server says otherwise, honestly: a bar that pretends to know how
 * far a LibreOffice conversion has got is a bar that sits at 90% for a minute. What is
 * specific is the sentence, and the one stage that names the operation is the tool's own
 * (`tool.<id>.ui.progress.stage.process`). A job that works page by page — OCR, which takes
 * seconds a page — reports its count, and then the bar is determinate and the count is said.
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

/** The page count under the stage's sentence, when there is one. Exported for the test. */
export function jobPagesText(stage: JobStage | undefined): { readonly id: StringId; readonly params: StringParams } | undefined {
  if (stage?.stage !== 'convert' || stage.pages === undefined) return undefined;
  return { id: 'job.stage.pages', params: { completed: stage.pages.done, total: stage.pages.total } };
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
  const pages = jobPagesText(stage);
  const counted = stage?.stage === 'convert' ? stage.pages : undefined;
  return (
    <section class="mp-progress" aria-live="polite" aria-busy="true">
      <p class="mp-progress__stage">{t(text.id, text.params)}</p>
      {pages === undefined ? null : <p class="mp-progress__count">{t(pages.id, pages.params)}</p>}
      {counted === undefined ? <progress class="mp-progress__bar" /> : <progress class="mp-progress__bar" value={counted.done} max={counted.total} />}
      <button type="button" class="mp-button mp-button--quiet" onClick={onCancel}>
        {t('action.cancel')}
      </button>
    </section>
  );
}
