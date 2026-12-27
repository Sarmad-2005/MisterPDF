/**
 * The files intake would not take — D-8, UI-02, UI-10.
 *
 * Pure presentation over props, identical in both islands down to the key: a heading, an
 * `ErrorNotice` per rejected file, and a way to dismiss the lot.
 *
 * A drop of five files where one is a photograph accepts four and reports one rejection
 * (see `intake/accept.ts`). This is the report. The alternative — refusing the set — makes
 * the user find the bad file themselves and drop the other four again.
 *
 * Each rejection's file name is rendered *beside* its message and never inside it, which is
 * how the one piece of context that makes a rejection useful coexists with SEC-11: the name
 * comes from the selection, and the `ToolError` next to it carries none.
 */

import type { JSX } from 'preact';

import { useText } from '../catalogue.js';
import { ErrorNotice } from '../error/ErrorNotice.js';
import type { Rejection } from '../intake/accept.js';

export interface RejectionListProps {
  readonly rejections: readonly Rejection[];
  readonly onDismiss: () => void;
}

export function RejectionList({ rejections, onDismiss }: RejectionListProps): JSX.Element | null {
  const t = useText();

  // Nothing rejected, nothing to say. Returned from here rather than guarded at each call
  // site, because two islands guarding it identically is how this component came to exist.
  if (rejections.length === 0) return null;

  return (
    <section class="mp-rejections">
      <h2 class="mp-rejections__heading">{t('rejection.heading')}</h2>
      {rejections.map((rejection) => (
        // Keyed by name and kind together: the same file dropped twice is one rejection to
        // the user, and two files failing the same check are two.
        <ErrorNotice
          key={`${rejection.name}:${rejection.error.kind}`}
          error={rejection.error}
          subject={rejection.name}
        />
      ))}
      <button type="button" class="mp-button mp-button--quiet" onClick={onDismiss}>
        {t('rejection.dismiss')}
      </button>
    </section>
  );
}
