/**
 * How far along it is — UI-04.
 *
 * Determinate where progress is measurable, indeterminate otherwise, which is what UI-04
 * asks for and what `ToolProgress` already makes impossible to get wrong: the indeterminate
 * case cannot carry a fraction and the determinate case cannot omit one. This renders the
 * distinction rather than inventing it.
 *
 * A native `<progress>` element in both cases. With no `value` it is the platform's own
 * indeterminate bar, which animates without a line of CSS, announces itself to a screen
 * reader, and respects reduced-motion settings that a hand-rolled bar would not.
 */

import type { ToolProgress } from '@misterpdf/core';
import type { JSX } from 'preact';

import { useText } from '../catalogue.js';

export interface ProgressReportProps {
  readonly progress: ToolProgress;
  readonly onCancel: () => void;
}

export function ProgressReport({ progress, onCancel }: ProgressReportProps): JSX.Element {
  const t = useText();
  const stage = t(`progress.stage.${progress.stage}`);

  return (
    <section class="mp-progress" aria-live="polite" aria-busy="true">
      <p class="mp-progress__stage">{stage}</p>
      {progress.determinacy === 'determinate' ? (
        <>
          <progress class="mp-progress__bar" value={progress.completed} max={progress.total} />
          <p class="mp-progress__count">
            {t('progress.count', { completed: progress.completed, total: progress.total })}
          </p>
        </>
      ) : (
        <>
          <progress class="mp-progress__bar" />
          <p class="mp-progress__count">{t('progress.working')}</p>
        </>
      )}
      <button type="button" class="mp-button mp-button--quiet" onClick={onCancel}>
        {t('action.cancel')}
      </button>
    </section>
  );
}
