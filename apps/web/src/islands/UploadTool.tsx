/**
 * A server-tier tool, as the visitor drives it — FR-200, FR-202, FR-204, FR-206, UI-01,
 * UI-04, UI-05, UI-10.
 *
 * One island for every server-tier tool, because nothing in it depends on which tool it is:
 * one file in, one button, the job's progress, and the result. Everything that does differ —
 * the formats, the words, the operation the file is sent to — arrives from the registry entry
 * by way of the mount, so a fourth conversion is a registry entry, catalogue copy, an API
 * operation and a mount file, and nothing here. The client tools each have their own island
 * because each has its own options; these have none.
 *
 * No worker and no engine: the work is the server's (FR-227), so this bundle is intake, a
 * fetch loop and the result screen.
 *
 * Two other ways in, where a mount offers them, and HTML to PDF's is the one that does
 * (FR-207): markup pasted into a box, sent exactly as an HTML file would be; and a web
 * address, sent on its own for the server to fetch. An address is offered only when the
 * mount names the sites the server renders from (SEC-06), and the island says which — the
 * server refuses any other whatever this allows, so the list here is a courtesy, not a guard.
 */

import { useCallback, useMemo, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  asFileName,
  createError,
  derivedName,
  type FormatId,
  type MaximumDocuments,
  type RegisteredToolId,
  type ToolError,
} from '@misterpdf/core';
import {
  ErrorNotice,
  JobProgress,
  RejectionList,
  ResultDelivery,
  UploadIntake,
  toolActionId,
  toolResultStrings,
  toolSelectionHeadingId,
  useServerJob,
  useText,
  type IntakeLimits,
  type Rejection,
  type ServerJobSettings,
  type UploadFile,
  type UploadOutcome,
} from '@misterpdf/ui';
import { siteAnalytics } from '../analytics/site.js';

export interface UploadToolProps {
  readonly toolId: RegisteredToolId;
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly outputFormat: FormatId;
  /** The upload cap (FR-221), as both the per-file and the total limit. */
  readonly maxUploadBytes: number;
  readonly server: ServerJobSettings;
  /** Offer a box to paste markup into, sent as an HTML file would be (FR-207). */
  readonly pasteMarkup?: boolean;
  /**
   * Offer a web address, on these sites only (FR-207, SEC-06). Empty or absent, no address
   * is offered: the server would refuse every one.
   */
  readonly addressHosts?: readonly string[];
}

type InputMode = 'file' | 'markup' | 'address';

const MODE_LABELS = {
  file: 'upload.mode.file',
  markup: 'upload.mode.markup',
  address: 'upload.mode.address',
} as const;

/** What pasted markup is called on its way out: never anything the user typed. */
const PASTED_NAME = 'pasted.html'; // config-exempt: a fixed name for pasted markup, not a tunable
const MARKUP_TYPE = 'text/html'; // config-exempt: the media type of HTML, RFC 2854

/** A host as an allowlist names it: lower case, no trailing dot, no brackets round IPv6. */
function hostOf(address: string): string | undefined {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  return url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[(.*)\]$/, '$1');
}

const sameHost = (host: string): string => host.toLowerCase().replace(/\.$/, '').replace(/^\[(.*)\]$/, '$1');

export function UploadTool({
  toolId,
  acceptedFormats,
  maximumDocuments,
  outputFormat,
  maxUploadBytes,
  server,
  pasteMarkup = false,
  addressHosts = [],
}: UploadToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<UploadFile<File> | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const modes: readonly InputMode[] = useMemo(
    () => ['file', ...(pasteMarkup ? (['markup'] as const) : []), ...(addressHosts.length > 0 ? (['address'] as const) : [])],
    [pasteMarkup, addressHosts],
  );
  const [mode, setMode] = useState<InputMode>('file');
  const [markup, setMarkup] = useState('');
  const [address, setAddress] = useState('');
  const [refusal, setRefusal] = useState<ToolError | undefined>(undefined);
  const sites = addressHosts.join(', ');

  const limits: IntakeLimits = useMemo(
    () => ({ maxFileBytes: maxUploadBytes, maxTotalBytes: maxUploadBytes }),
    [maxUploadBytes],
  );
  const jobOptions = useMemo(
    () => ({ tool: toolId, settings: server, acceptedFormats, outputFormat, analytics: siteAnalytics }),
    [toolId, server, acceptedFormats, outputFormat],
  );
  const job = useServerJob(jobOptions);

  const canStart =
    job.phase === 'choosing' &&
    (mode === 'file' ? selected !== undefined : mode === 'markup' ? markup.trim() !== '' : address.trim() !== '');

  const onIntake = useCallback(
    (outcome: UploadOutcome<File>): void => {
      // One document, so a new file replaces the old one (D-6).
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      job.clearOutcome();
    },
    [job],
  );

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setMarkup('');
    setAddress('');
    setRefusal(undefined);
    job.reset();
  };

  const start = (): void => {
    if (!canStart) return;
    setRejections([]);
    setRefusal(undefined);
    if (mode === 'file') {
      if (selected !== undefined) job.start(selected);
      return;
    }
    if (mode === 'markup') {
      const file = new File([markup], PASTED_NAME, { type: MARKUP_TYPE });
      // The server's cap applies to pasted markup as to a file (FR-221), and is said here
      // rather than after the upload.
      if (file.size > maxUploadBytes) {
        setRefusal(createError('FileTooLarge', { limitBytes: maxUploadBytes, actualBytes: file.size }));
        return;
      }
      job.start({ file, name: asFileName(PASTED_NAME), sizeBytes: file.size });
      return;
    }
    const host = hostOf(address);
    if (host === undefined || !addressHosts.some((allowed) => sameHost(allowed) === host)) {
      setRefusal(createError('InvalidInput', { expectation: 'web-address' }));
      return;
    }
    // Named for the site, which is what the visitor typed and never leaves the page again.
    job.startAddress(address.trim(), derivedName(host.replaceAll(/[^a-z0-9]+/g, '-'), [], outputFormat));
  };

  if (job.phase === 'done' && job.output !== undefined) {
    return (
      <ResultDelivery
        documents={job.output}
        strings={toolResultStrings(toolId, job.output.length)}
        summaryParams={{ count: job.output.length }}
        onStartOver={startOver}
      />
    );
  }

  const shown = refusal ?? job.error;

  return (
    <div class="mp-tool">
      {modes.length > 1 ? (
        <fieldset class="mp-modes" disabled={job.running}>
          <legend class="mp-modes__legend">{t('upload.mode.heading')}</legend>
          {modes.map((candidate) => (
            <label class="mp-modes__option" key={candidate}>
              <input
                type="radio"
                name="upload-mode"
                value={candidate}
                checked={mode === candidate}
                onChange={() => {
                  setMode(candidate);
                  setRefusal(undefined);
                  job.clearOutcome();
                }}
              />
              <span class="mp-modes__label">{t(MODE_LABELS[candidate])}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {mode === 'markup' ? (
        <p class="mp-field">
          <label class="mp-field__label" for="upload-markup">
            {t('upload.markup.label')}
          </label>
          <textarea
            id="upload-markup"
            class="mp-field__input mp-field__input--code"
            rows={10}
            spellcheck={false}
            value={markup}
            disabled={job.running}
            onInput={(event) => {
              setMarkup(event.currentTarget.value);
              setRefusal(undefined);
            }}
          />
          <span class="mp-field__hint">
            {addressHosts.length > 0 ? t('upload.markup.hint.sites', { sites }) : t('upload.markup.hint.none')}
          </span>
        </p>
      ) : null}

      {mode === 'address' ? (
        <p class="mp-field">
          <label class="mp-field__label" for="upload-address">
            {t('upload.address.label')}
          </label>
          <input
            id="upload-address"
            class="mp-field__input"
            type="url"
            inputMode="url"
            autoComplete="off"
            value={address}
            disabled={job.running}
            onInput={(event) => {
              setAddress(event.currentTarget.value);
              setRefusal(undefined);
            }}
          />
          <span class="mp-field__hint">{t('upload.address.hint', { sites })}</span>
        </p>
      ) : null}

      {mode !== 'file' ? null : (
        <UploadIntake
          acceptedFormats={acceptedFormats}
          limits={limits}
          maximumDocuments={maximumDocuments}
          selectedBytes={0}
          selectedCount={0}
          onIntake={onIntake}
          disabled={job.running}
        />
      )}

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {mode !== 'file' || selected === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <p class="mp-chosen__name">{selected.name}</p>
        </section>
      )}

      {shown === undefined ? null : <ErrorNotice error={shown} />}
      {job.cancelled ? <p class="mp-cancelled">{t('job.cancelled')}</p> : null}

      {job.running ? (
        <JobProgress tool={toolId} stage={job.stage} onCancel={job.cancel} />
      ) : (
        <button
          type="button"
          class="mp-button mp-button--primary mp-button--action"
          disabled={!canStart}
          onClick={start}
        >
          {t(toolActionId(toolId))}
        </button>
      )}
    </div>
  );
}
