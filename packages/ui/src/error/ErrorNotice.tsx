/**
 * A failure, as the person reads it — UI-10.
 *
 * Cause then corrective action, in plain language, with no codes. Both halves are
 * mandatory: a cause with no action is a dead end, and an action with no cause is a
 * non-sequitur. The component writes neither — `renderUserMessageParts` picks the catalogue
 * entries from the error's kind, which is the whole point of a tool choosing a kind rather
 * than writing a message.
 *
 * `role="alert"` so that a rejection is announced rather than silently appearing below the
 * fold on a phone (UI-07).
 */

import { renderUserMessageParts, type ToolError } from '@misterpdf/core';
import { useContext } from 'preact/hooks';
import type { JSX } from 'preact';

import { CatalogueContext } from '../catalogue.js';

export interface ErrorNoticeProps {
  readonly error: ToolError;
  /**
   * What the failure was about, shown beside the message and never inside it.
   *
   * A file name is the one piece of context that makes a rejection useful when several
   * files were dropped at once, and it is also exactly what SEC-11 keeps out of an error
   * payload. Both hold: it arrives as a separate prop, from the selection, and the
   * `ToolError` it sits next to still carries nothing.
   */
  readonly subject?: string;
}

export function ErrorNotice({ error, subject }: ErrorNoticeProps): JSX.Element {
  const catalogue = useContext(CatalogueContext);
  const { cause, action } = renderUserMessageParts(error, catalogue);

  return (
    <div class="mp-error" role="alert">
      {subject === undefined ? null : <p class="mp-error__subject">{subject}</p>}
      <p class="mp-error__cause">{cause}</p>
      <p class="mp-error__action">{action}</p>
    </div>
  );
}
