/**
 * Protect PDF, as the user drives it — FR-116, UI-01, UI-04, UI-10, UI-11, FR-501.
 *
 * A form and a file, and no page grid: encryption is a property of the document rather than of
 * its pages, so there is nothing to choose among and nothing to rasterise. That is 107KB of
 * pdf.js this route does not ship, which matters more here than on most routes because the
 * route it *does* ship is the heaviest engine in the product.
 *
 * ## What hydrating this route costs, and what it does not
 *
 * Nothing of the structure engine. It is reached through `await import` inside the worker's half of the
 * tools package (`engines/structure/program.ts`), and the worker itself is constructed on the first press —
 * so the page's own bundle is Preact, this component, and the shared kernel. The 1.27MB of
 * WebAssembly arrives when somebody actually protects a document, which is FR-501.
 *
 * Nothing is imported from `@misterpdf/tools-client` except types, which
 * `verbatimModuleSyntax` erases entirely. That is not fastidiousness: a value import of that
 * package pulls in its index, which re-exports every tool and therefore statically imports
 * pdf-lib, and 166KB of an engine this route never uses would land in the page's own bundle.
 * `routes.test.ts` asserts it per island. It is also why the password rule is duplicated in
 * `./protect/password.ts` rather than imported — see that file, and the test beside it that
 * keeps the two copies honest.
 *
 * ## Why the password is typed twice
 *
 * Because there is no recovery. FR-117 removes protection from a document whose password the
 * user supplies, and nothing anywhere removes it from a document whose password nobody has: a
 * typo in this field is a document that is gone. A confirmation field is the cheapest guard
 * against the one mistake on this route that cannot be undone, and the mismatch is shown
 * rather than silently disabling the action (UI-10).
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import type {
  FormatId,
  MaximumDocuments,
  RegisteredToolId,
  StringId,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';
import type { DocumentPermissions, ProtectPdfOptions } from '@misterpdf/tools-client';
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

import { passwordIsUsable } from './protect/password.js';
import { siteAnalytics } from '../analytics/site.js';

export interface ProtectPdfToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly toolId: RegisteredToolId;
}

/**
 * The four permissions, in the order the form asks about them.
 *
 * A list rather than four hand-written checkboxes, so that the label key and the option field
 * are paired in one place — `permissionLabelId` is exported beside it for the same reason
 * `pageSizeLabelId` is on JPG to PDF: the pairing is what a test can assert.
 */
const PERMISSION_FIELDS = ['printing', 'copying', 'modifying', 'annotating'] as const;

/** The label for one permission. */
export function permissionLabelId(field: keyof DocumentPermissions): StringId {
  return `tool.protect-pdf.ui.permissions.${field}`;
}

/** Everything allowed, which is what a password alone restricts. */
const PERMISSIVE: DocumentPermissions = {
  printing: true,
  copying: true,
  modifying: true,
  annotating: true,
};

function createProtectPdfWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/protect-pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

export function ProtectPdfTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  toolId,
}: ProtectPdfToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);

  const [userPassword, setUserPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [permissions, setPermissions] = useState<DocumentPermissions>(PERMISSIVE);

  const run = useToolRun<ProtectPdfOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createProtectPdfWorker,
    deadlines,
  });

  const selectedBytes = selected?.sizeBytes ?? 0;

  // Every reason the action cannot be taken yet, each with its own sentence. A single
  // `canStart` boolean would grey the button out and say nothing, which is the failure UI-10
  // is about: the user cannot tell a missing password from a mistyped one.
  const mismatched = confirmation !== userPassword;
  const unusable = !passwordIsUsable(userPassword) || !passwordIsUsable(ownerPassword);
  const noPassword = userPassword.length === 0 && ownerPassword.length === 0;
  const canStart =
    run.phase === 'choosing' && selected !== undefined && !mismatched && !unusable && !noPassword;

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      // One document, so a new file replaces the old one: encryption is a property of a file
      // and there is nothing to arrange. `accepted` holds at most one, because the route
      // declares `maximumDocuments: 1` and intake refuses the rest (D-6).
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
    // The passwords are cleared too. They are the user's secret and there is no reason for
    // them to survive a finished run in a form field somebody may walk away from (INV-6 is
    // about files, and the same instinct applies here).
    setUserPassword('');
    setConfirmation('');
    setOwnerPassword('');
    setPermissions(PERMISSIVE);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], { userPassword, ownerPassword, permissions });
  };

  const textFrom = (event: Event, fallback: string): string => {
    const input = event.currentTarget;
    return input instanceof HTMLInputElement ? input.value : fallback;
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
        selectedBytes={selectedBytes}
        maximumDocuments={maximumDocuments}
        selectedCount={selected === undefined ? 0 : 1}
        onIntake={onIntake}
        disabled={run.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {/*
        The chosen file, as Split renders it rather than as `SelectionList` would. The list
        component offers drag-to-reorder and a position per row, which is the right affordance
        for a set of files and a misleading one for a single document — there is no order to
        arrange and no second file to wait for.
      */}
      {selected === undefined ? null : (
        <section class="mp-chosen">
          <h2 class="mp-chosen__heading">{t(toolSelectionHeadingId(toolId))}</h2>
          <p class="mp-chosen__name">{selected.name}</p>
        </section>
      )}

      <section class="mp-overlay__fields">
        <h3 class="mp-overlay__legend">{t('tool.protect-pdf.ui.password.heading')}</h3>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.protect-pdf.ui.password.user')}</span>
          <input
            type="password"
            autocomplete="new-password"
            value={userPassword}
            disabled={run.running}
            onInput={(event) => setUserPassword(textFrom(event, userPassword))}
          />
        </label>
        <p class="mp-overlay__note">{t('tool.protect-pdf.ui.password.user.hint')}</p>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.protect-pdf.ui.password.confirm')}</span>
          <input
            type="password"
            autocomplete="new-password"
            value={confirmation}
            disabled={run.running}
            onInput={(event) => setConfirmation(textFrom(event, confirmation))}
          />
        </label>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.protect-pdf.ui.password.owner')}</span>
          <input
            type="password"
            autocomplete="new-password"
            value={ownerPassword}
            disabled={run.running}
            onInput={(event) => setOwnerPassword(textFrom(event, ownerPassword))}
          />
        </label>
        <p class="mp-overlay__note">{t('tool.protect-pdf.ui.password.owner.note')}</p>

        <h3 class="mp-overlay__legend">{t('tool.protect-pdf.ui.permissions.heading')}</h3>
        {PERMISSION_FIELDS.map((field) => (
          <label class="mp-overlay__option" key={field}>
            <input
              type="checkbox"
              checked={permissions[field]}
              disabled={run.running}
              onChange={() =>
                setPermissions((current) => ({ ...current, [field]: !current[field] }))
              }
            />
            <span class="mp-overlay__label">{t(permissionLabelId(field))}</span>
          </label>
        ))}
        <p class="mp-overlay__note">{t('tool.protect-pdf.ui.permissions.note')}</p>
        <p class="mp-overlay__note">{t('tool.protect-pdf.ui.encryption.note')}</p>
      </section>

      {/* Each refusal says which one it is. See `canStart` above for why. */}
      {unusable ? <p class="mp-cancelled">{t('tool.protect-pdf.ui.password.unusable')}</p> : null}
      {!unusable && mismatched ? (
        <p class="mp-cancelled">{t('tool.protect-pdf.ui.password.mismatch')}</p>
      ) : null}
      {!unusable && !mismatched && noPassword ? (
        <p class="mp-overlay__note">{t('tool.protect-pdf.ui.password.needed')}</p>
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
