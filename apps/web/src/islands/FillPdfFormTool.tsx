/**
 * Fill PDF form, as the user drives it — FR-119, UI-01, UI-04, UI-07, UI-10, UI-11, FR-501.
 *
 * ## It reads first, like Edit metadata
 *
 * The inputs *are* the form's fields, so choosing a file starts a read — on the shared read bridge,
 * through `../forms/read.ts` — and the fields appear once it answers, already holding whatever the
 * document held. A form that cannot be filled (an XFA form, a document with no fields) is refused
 * at the read, through `ErrorNotice`, with the same refusal the tool would give; the person learns
 * it at the drop rather than after looking for fields that are not there.
 *
 * ## One input per field, of the field's own kind
 *
 * Text is a text box, or a text area where the field is multiline, carrying the field's own
 * `maxlength`. A checkbox is a checkbox. A radio group is a set of radios, with "none of these" as
 * the way back to no choice. A dropdown is a `<select>`, or a text box with suggestions where the
 * form's author allowed typing. A list that takes several choices is a group of checkboxes rather
 * than a `<select multiple>`, because the multiple select is the one native control that is hard
 * to operate on a phone and nearly impossible without a mouse (UI-07).
 *
 * The constraints are the inputs' own rather than a validation pass afterwards: a read-only field's
 * input is disabled, a list offers only its options, a box stops at its length. The one constraint
 * an input cannot hold is "required", so required fields say so in words — not by colour or an
 * asterisk alone (UI-07) — and the count of those still empty sits above the button, which stays
 * disabled until it is zero. The tool refuses the same thing for a programmatic caller.
 *
 * ## What the run is handed
 *
 * Only the values the person changed. The tool leaves an unnamed field alone, so this is the same
 * document either way, and it means a field the person never touched keeps the appearance its
 * author drew rather than one regenerated in Helvetica.
 */

import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  createError,
  isToolError,
  type FormatId,
  type MaximumDocuments,
  type RegisteredToolId,
  type ToolError,
  type ToolRunDeadlines,
  type WorkerHostPort,
} from '@misterpdf/core';
import type {
  FieldValue,
  FillPdfFormOptions,
  FormField,
  FormInventory,
} from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  toolActionId,
  toolProgressStrings,
  toolResultStrings,
  toolSelectionHeadingId,
  useText,
  useToolRun,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type Rejection,
} from '@misterpdf/ui';

import { readFormInWorker } from '../forms/read.js';
import { changedValues, fieldsByPage, initialValues, unmetRequired } from '../forms/values.js';
import { siteAnalytics } from '../analytics/site.js';

export interface FillPdfFormToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

function createFillPdfFormWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/fill-pdf-form.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

/** The kind behind a rejected read; anything unrecognisable is ours, and rendered as such. */
function errorOf(thrown: unknown): ToolError {
  const error: unknown = (thrown as { readonly error?: unknown } | null)?.error;
  return isToolError(error) ? error : createError('Internal', {});
}

/** The value of the input an event came from, whatever kind of input it is. */
function inputValue(event: Event): string {
  const target = event.currentTarget;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return target.value;
  }
  return '';
}

/** Whether a checkbox an event came from is ticked. */
function inputChecked(event: Event): boolean {
  const target = event.currentTarget;
  return target instanceof HTMLInputElement && target.checked;
}

interface FieldInputProps {
  readonly field: FormField;
  readonly value: FieldValue | undefined;
  readonly index: number;
  readonly disabled: boolean;
  readonly onChange: (value: FieldValue) => void;
}

/** The words under a field's label: required, locked, a length limit. */
function FieldMarkers({ field }: { readonly field: FormField }): JSX.Element | null {
  const t = useText();
  const markers: string[] = [];
  if (field.required && !field.readOnly) markers.push(t('tool.fill-pdf-form.ui.required'));
  if (field.readOnly) markers.push(t('tool.fill-pdf-form.ui.read-only'));
  if (field.kind === 'text' && field.maxLength !== null) {
    markers.push(t('tool.fill-pdf-form.ui.max-length', { count: field.maxLength }));
  }
  if (markers.length === 0) return null;
  return <span class="mp-form__markers">{markers.join(' · ')}</span>;
}

/** One field's input, of its own kind. */
function FieldInput({ field, value, index, disabled, onChange }: FieldInputProps): JSX.Element | null {
  const t = useText();
  const locked = disabled || field.readOnly;

  if (field.kind === 'text' && value?.kind === 'text') {
    const common = {
      value: value.text,
      disabled: locked,
      'aria-required': field.required,
      ...(field.maxLength === null ? {} : { maxLength: field.maxLength }),
      onInput: (event: Event) => onChange({ ...value, text: inputValue(event) }),
    };
    return (
      <label class="mp-overlay__field">
        <span class="mp-overlay__label">{field.label}</span>
        <FieldMarkers field={field} />
        {field.multiline ? (
          <textarea class="mp-form__text" rows={4} {...common} />
        ) : (
          <input
            class="mp-form__text"
            type={field.password ? 'password' : 'text'}
            autocomplete="off"
            {...common}
          />
        )}
        {field.password ? (
          <span class="mp-overlay__note">{t('tool.fill-pdf-form.ui.password.note')}</span>
        ) : null}
      </label>
    );
  }

  if (field.kind === 'checkbox' && value?.kind === 'checkbox') {
    return (
      <label class="mp-overlay__field mp-form__check">
        <input
          type="checkbox"
          checked={value.checked}
          disabled={locked}
          aria-required={field.required}
          onChange={(event) => onChange({ ...value, checked: inputChecked(event) })}
        />
        <span class="mp-overlay__label">{field.label}</span>
        <FieldMarkers field={field} />
      </label>
    );
  }

  if (field.kind === 'radio' && value?.kind === 'radio') {
    const group = `mp-fill-${index}`;
    return (
      <fieldset class="mp-overlay__fields mp-form__group" disabled={locked}>
        <legend class="mp-overlay__label">{field.label}</legend>
        <FieldMarkers field={field} />
        {field.options.map((option) => (
          <label key={option} class="mp-overlay__option">
            <input
              type="radio"
              name={group}
              checked={value.selected === option}
              onChange={() => onChange({ ...value, selected: option })}
            />
            <span>{option}</span>
          </label>
        ))}
        <label class="mp-overlay__option">
          <input
            type="radio"
            name={group}
            checked={value.selected === null}
            onChange={() => onChange({ ...value, selected: null })}
          />
          <span>{t('tool.fill-pdf-form.ui.radio.clear')}</span>
        </label>
      </fieldset>
    );
  }

  const choice =
    (field.kind === 'dropdown' || field.kind === 'listbox') &&
    (value?.kind === 'dropdown' || value?.kind === 'listbox')
      ? { field, value }
      : undefined;
  if (choice === undefined) return null;

  // Several choices: a group of checkboxes, for the reason in the heading.
  if (choice.field.multiSelect) {
    const selected = new Set(choice.value.selected);
    return (
      <fieldset class="mp-overlay__fields mp-form__group" disabled={locked}>
        <legend class="mp-overlay__label">{field.label}</legend>
        <FieldMarkers field={field} />
        {choice.field.options.map((option) => (
          <label key={option} class="mp-overlay__option">
            <input
              type="checkbox"
              checked={selected.has(option)}
              onChange={(event) => {
                const next = inputChecked(event)
                  ? [...choice.field.options].filter((entry) => entry === option || selected.has(entry))
                  : choice.value.selected.filter((entry) => entry !== option);
                onChange({ ...choice.value, selected: next });
              }}
            />
            <span>{option}</span>
          </label>
        ))}
      </fieldset>
    );
  }

  // One choice, which the person may type where the form's author allowed it.
  if (choice.field.kind === 'dropdown' && choice.field.editable) {
    const list = `mp-fill-${index}-options`;
    return (
      <label class="mp-overlay__field">
        <span class="mp-overlay__label">{field.label}</span>
        <FieldMarkers field={field} />
        <input
          class="mp-form__text"
          type="text"
          list={list}
          value={choice.value.selected[0] ?? ''}
          disabled={locked}
          aria-required={field.required}
          onInput={(event) => {
            const typed = inputValue(event);
            onChange({ ...choice.value, selected: typed.length === 0 ? [] : [typed] });
          }}
        />
        <datalist id={list}>
          {choice.field.options.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      </label>
    );
  }

  return (
    <label class="mp-overlay__field">
      <span class="mp-overlay__label">{field.label}</span>
      <FieldMarkers field={field} />
      <select
        class="mp-form__select"
        value={choice.value.selected[0] ?? ''}
        disabled={locked}
        aria-required={field.required}
        onChange={(event) => {
          const picked = inputValue(event);
          onChange({ ...choice.value, selected: picked.length === 0 ? [] : [picked] });
        }}
      >
        <option value="">{t('tool.fill-pdf-form.ui.choose')}</option>
        {choice.field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

export function FillPdfFormTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: FillPdfFormToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [inventory, setInventory] = useState<FormInventory | undefined>(undefined);
  const [values, setValues] = useState<ReadonlyMap<string, FieldValue>>(new Map());
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<ToolError | undefined>(undefined);

  const run = useToolRun<FillPdfFormOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createFillPdfFormWorker,
    deadlines,
  });

  const fields = useMemo(
    () =>
      (inventory?.fields ?? []).filter(
        (field) => field.kind !== 'signature' && field.kind !== 'button',
      ),
    [inventory],
  );
  const groups = useMemo(() => fieldsByPage(fields), [fields]);
  const unmet = useMemo(() => unmetRequired(fields, values), [fields, values]);
  const hasSignatureField = inventory?.fields.some((field) => field.kind === 'signature') ?? false;

  const canStart =
    run.phase === 'choosing' &&
    selected !== undefined &&
    inventory !== undefined &&
    !reading &&
    unmet.length === 0;

  // The read, when the chosen file changes. Tied to the file by the effect, so choosing a second
  // form while the first is still being read cancels the first rather than racing it.
  useEffect(() => {
    if (selected === undefined) return undefined;

    const controller = new AbortController();
    setReading(true);
    setReadError(undefined);
    setInventory(undefined);

    void selected.file
      .arrayBuffer()
      .then((buffer: ArrayBuffer) => readFormInWorker(new Uint8Array(buffer), controller.signal))
      .then(
        (found: FormInventory) => {
          if (controller.signal.aborted) return;
          setInventory(found);
          setValues(initialValues(found.fields));
          setReading(false);
        },
        (thrown: unknown) => {
          if (controller.signal.aborted) return;
          setReading(false);
          setReadError(errorOf(thrown));
        },
      );

    return () => controller.abort();
  }, [selected]);

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      run.clearOutcome();
    },
    [run],
  );

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setInventory(undefined);
    setValues(new Map());
    setReadError(undefined);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], { values: changedValues(fields, values) });
  };

  const setValue = (value: FieldValue): void => {
    setValues((current) => new Map(current).set(value.name, value));
    run.clearOutcome();
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, run.output.length)}
        summaryParams={{ count: run.output.length }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div class="mp-tool">
      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={selected?.sizeBytes ?? 0}
        maximumDocuments={maximumDocuments}
        selectedCount={selected === undefined ? 0 : 1}
        onIntake={onIntake}
        disabled={run.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {selected === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <p class="mp-chosen__name">{selected.name}</p>
        </section>
      )}

      {reading ? <p class="mp-overlay__note">{t('tool.fill-pdf-form.ui.reading')}</p> : null}
      {readError === undefined ? null : <ErrorNotice error={readError} />}

      {inventory === undefined ? null : (
        <section class="mp-form">
          <h2 class="mp-overlay__legend">{t('tool.fill-pdf-form.ui.fields.heading')}</h2>

          {inventory.technology === 'hybrid' ? (
            <p class="mp-overlay__warning">{t('tool.fill-pdf-form.ui.hybrid')}</p>
          ) : null}

          {groups.map((group) => (
            <div key={group.pageIndex ?? 'none'} class="mp-form__page">
              {group.pageIndex === undefined ? null : (
                <h3 class="mp-form__page-heading">
                  {t('tool.fill-pdf-form.ui.page', { page: group.pageIndex + 1 })}
                </h3>
              )}
              {group.fields.map((field) => (
                <FieldInput
                  key={field.name}
                  field={field}
                  value={values.get(field.name)}
                  index={fields.findIndex((entry) => entry.name === field.name)}
                  disabled={run.running}
                  onChange={setValue}
                />
              ))}
            </div>
          ))}

          {hasSignatureField ? (
            <p class="mp-overlay__note">{t('tool.fill-pdf-form.ui.signature-fields')}</p>
          ) : null}
        </section>
      )}

      {inventory !== undefined && unmet.length > 0 ? (
        <p class="mp-form__unmet" role="status">
          {t(unmet.length === 1 ? 'tool.fill-pdf-form.ui.unmet.one' : 'tool.fill-pdf-form.ui.unmet.other', {
            count: unmet.length,
          })}
        </p>
      ) : null}

      {run.error === undefined ? null : <ErrorNotice error={run.error} />}
      {run.cancelled ? <p class="mp-cancelled">{t('progress.cancelled')}</p> : null}

      {run.running && run.progress !== undefined ? (
        <ProgressReport
          progress={run.progress}
          strings={toolProgressStrings(toolId)}
          onCancel={run.cancel}
        />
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
