/**
 * Add header and footer, as the user drives it — FR-110, UI-01, UI-04, UI-11, PR-12, FR-501.
 *
 * Two bands, each with a switch, a line of text and its own position on the preview. The tool
 * sees only a list, because a header and a footer differ in nothing but placement; the naming
 * is here, which is where it is read.
 *
 * ## The date is computed here, and that is the point
 *
 * `ToolContext` is a progress callback and an abort signal, so the tool has no clock — and if
 * it had one it could not format a date in the user's language, because `packages/tools-client`
 * does not know what that is. This island does: `toLocaleDateString()` with no argument uses
 * the browser's own locale, which is the user's answer rather than ours. The field is then
 * theirs to edit, because a date somebody wants in a document is not always today's.
 *
 * A consequence worth knowing about: a locale that formats dates in Arabic-Indic digits
 * produces text the standard font cannot draw, and the tool refuses it. That is the same
 * refusal any non-Latin text gets, the message says what to do, and the field is editable. The
 * alternative — this island silently rewriting the user's locale into ASCII — would be worse.
 *
 * ## The tokens are offered, not explained in prose
 *
 * Each token's own spelling comes from `TOKEN_NAMES` in `packages/core` and is passed into the
 * catalogue sentence as a parameter. A catalogue that spelled `{n}` out in English would be one
 * a translator could mistype into a token `expandTokens` does not know — which is then drawn
 * onto somebody's page with the braces still in it.
 *
 * ## Why this route starts with every page selected
 *
 * Putting a footer on a whole document is the common case, as numbering one is. Remove and
 * extract start the other way, because nobody opens Remove pages wanting to remove all of them.
 */

import { useCallback, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import {
  TOKEN_NAMES,
  type FormatId,
  type MaximumDocuments,
  type OverlayPlacement,
  type RegisteredToolId,
  type StringId,
  type TokenName,
  type ToolRunDeadlines,
  type WorkerHostPort,
} from '@misterpdf/core';
import type { AddHeaderFooterOptions, HeaderFooterBand } from '@misterpdf/tools-client';
import {
  ErrorNotice,
  FileIntake,
  NO_PAGES,
  OverlayPositioner,
  PageSelector,
  ProgressReport,
  RejectionList,
  ResultDelivery,
  selectEveryPage,
  toolActionId,
  toolProgressStrings,
  toolResultStrings,
  toolSelectionHeadingId,
  usePageThumbnails,
  useText,
  useToolRun,
  type AcceptedFile,
  type IntakeLimits,
  type IntakeOutcome,
  type OverlayControl,
  type PageSelection,
  type Rejection,
} from '@misterpdf/ui';

import { renderPdfThumbnails } from '../thumbnails/render.js';
import { siteAnalytics } from '../analytics/site.js';

export interface AddHeaderFooterToolProps {
  readonly acceptedFormats: readonly FormatId[];
  readonly maximumDocuments: MaximumDocuments;
  readonly limits: IntakeLimits;
  readonly deadlines: ToolRunDeadlines;
  readonly thumbnailEdgePx: number;
  readonly toolId: RegisteredToolId;
}

/** One band as the form holds it, before it is decided whether to send it. */
export interface BandDraft {
  readonly enabled: boolean;
  readonly template: string;
  readonly placement: OverlayPlacement;
  readonly fontSizePt: number;
}

/**
 * The bands to send, from the two the form holds.
 *
 * Exported for its own test, which is the convention `optionsFrom`, `cropBoxFrom` and
 * `sortInputs` already follow on the other Batch B routes.
 *
 * A band that is switched off is left out, and so is one whose text is blank: an enabled band
 * with nothing in it would draw an empty string, which costs a content stream and produces
 * nothing a reader can see. The order is kept, so the header is drawn before the footer — not
 * that it matters to the output, but a reproducible order is one less thing to wonder about
 * when reading a content stream back.
 */
export function bandsFrom(drafts: readonly BandDraft[]): readonly HeaderFooterBand[] {
  return drafts
    .filter((draft) => draft.enabled && draft.template.trim().length > 0)
    .map((draft) => ({
      template: draft.template,
      placement: draft.placement,
      fontSizePt: draft.fontSizePt,
    }));
}

/** The catalogue sentence offering one token. */
export function tokenHintId(token: TokenName): StringId {
  return `tool.add-header-footer.ui.tokens.${token}`;
}

/**
 * The token as the user has to type it, braces and all.
 *
 * A function rather than a template literal at the call site, for two reasons. The braces are
 * `expandTokens`'s syntax and belong beside the name it matches, not inside a JSX attribute;
 * and `{ token: \`{...}\` }` is a property called `token` assigned a string literal, which the
 * INV-4 config gate reads as a credential — correctly, by its own pattern, since it cannot
 * know this one means a placeholder.
 */
function tokenLiteral(token: TokenName): string {
  return `{${token}}`;
}

/** Position and nothing else: a header is not faded, turned or resized by its placement. */
const BAND_CONTROLS: readonly OverlayControl[] = Object.freeze<OverlayControl[]>([
  'anchor',
  'offset',
]);

/** Half an inch, which is where a running head sits on almost every printed document. */
const DEFAULT_MARGIN_PT = 36;
const DEFAULT_FONT_SIZE_PT = 10;
const FONT_SIZE_MIN = 4;
const FONT_SIZE_MAX = 72;

const HEADER_PLACEMENT: OverlayPlacement = Object.freeze({
  anchor: 'top-centre',
  offsetXPt: 0,
  // Negative: the anchor is the top edge and the band moves down into the page. The sign is
  // the Y axis pointing up, which is PDF user space and is stated once in `anchoredOrigin`.
  offsetYPt: -DEFAULT_MARGIN_PT,
  opacity: 1,
  rotationDegrees: 0,
  scale: 1,
});

const FOOTER_PLACEMENT: OverlayPlacement = Object.freeze({
  ...HEADER_PLACEMENT,
  anchor: 'bottom-centre',
  offsetYPt: DEFAULT_MARGIN_PT,
});

/** A sensible share of the page for a line of text, so the marker is visible on a phone. */
const BAND_EXTENT = Object.freeze({ widthFraction: 0.4, heightFraction: 0.035 });

function createHeaderFooterWorker(): WorkerHostPort {
  const worker = new Worker(new URL('../workers/add-header-footer.worker.ts', import.meta.url), {
    type: 'module',
  });
  return worker as unknown as WorkerHostPort;
}

/** Today, in the user's own locale. See the module heading for why this is the island's job. */
function today(): string {
  return new Date().toLocaleDateString();
}

export function AddHeaderFooterTool({
  acceptedFormats,
  maximumDocuments,
  limits,
  deadlines,
  thumbnailEdgePx,
  toolId,
}: AddHeaderFooterToolProps): JSX.Element {
  const t = useText();
  const [selected, setSelected] = useState<AcceptedFile | undefined>(undefined);
  const [rejections, setRejections] = useState<readonly Rejection[]>([]);
  const [selection, setSelection] = useState<PageSelection>(NO_PAGES);
  const [narrowed, setNarrowed] = useState(false);

  const [headerOn, setHeaderOn] = useState(false);
  const [headerText, setHeaderText] = useState('');
  const [headerPlacement, setHeaderPlacement] = useState<OverlayPlacement>(HEADER_PLACEMENT);

  const [footerOn, setFooterOn] = useState(true);
  const [footerText, setFooterText] = useState(t('tool.add-header-footer.ui.footer.template'));
  const [footerPlacement, setFooterPlacement] = useState<OverlayPlacement>(FOOTER_PLACEMENT);

  const [fontSizePt, setFontSizePt] = useState(DEFAULT_FONT_SIZE_PT);
  const [startAt, setStartAt] = useState(1);
  const [date, setDate] = useState(today);

  const pages = usePageThumbnails({
    file: selected?.file,
    render: renderPdfThumbnails,
    maxEdgePx: thumbnailEdgePx,
  });

  const run = useToolRun<AddHeaderFooterOptions>({
    analytics: siteAnalytics,
    tool: toolId,
    createWorker: createHeaderFooterWorker,
    deadlines,
  });

  const pageCount = pages.pageCount ?? 0;
  const shown = narrowed ? selection : selectEveryPage(pageCount);
  const stamping = narrowed ? selection.pages.length : pageCount;

  const bands = bandsFrom([
    { enabled: headerOn, template: headerText, placement: headerPlacement, fontSizePt },
    { enabled: footerOn, template: footerText, placement: footerPlacement, fontSizePt },
  ]);

  const canStart = run.phase === 'choosing' && stamping > 0 && bands.length > 0;

  const preview = pages.thumbnails.get(0);

  /** What the first stamped page will say, from the same template the tool is handed. */
  const sampleOf = (template: string): string =>
    template
      .replace('{n}', String(startAt))
      .replace('{total}', String(startAt + Math.max(stamping, 1) - 1))
      .replace('{pages}', String(Math.max(pageCount, 1)))
      .replace('{date}', date);

  const onSelectionChange = useCallback((next: PageSelection): void => {
    setNarrowed(true);
    setSelection(next);
  }, []);

  const onIntake = useCallback(
    (outcome: IntakeOutcome): void => {
      const first = outcome.accepted[0];
      if (first !== undefined) setSelected(first);
      setRejections(outcome.rejected);
      setSelection(NO_PAGES);
      setNarrowed(false);
      run.clearOutcome();
    },
    [run],
  );

  const startOver = (): void => {
    setSelected(undefined);
    setRejections([]);
    setSelection(NO_PAGES);
    setNarrowed(false);
    run.reset();
  };

  const start = (): void => {
    if (!canStart || selected === undefined) return;
    setRejections([]);
    run.start([selected], {
      pages: narrowed ? selection.pages : 'all',
      bands,
      startAt,
      date,
    });
  };

  const numberFrom = (event: Event, fallback: number): number => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return fallback;
    return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fallback;
  };

  const textFrom = (event: Event, fallback: string): string => {
    const input = event.currentTarget;
    return input instanceof HTMLInputElement ? input.value : fallback;
  };

  if (run.phase === 'done' && run.output !== undefined) {
    return (
      <ResultDelivery
        documents={run.output}
        strings={toolResultStrings(toolId, stamping)}
        summaryParams={{ count: stamping }}
        onStartOver={startOver}
      />
    );
  }

  return (
    <div class="mp-tool">
      <FileIntake
        acceptedFormats={acceptedFormats}
        limits={limits}
        selectedBytes={0}
        selectedCount={0}
        maximumDocuments={maximumDocuments}
        onIntake={onIntake}
        disabled={run.running}
      />

      <RejectionList rejections={rejections} onDismiss={() => setRejections([])} />

      {pages.failure === undefined ? null : <ErrorNotice error={pages.failure} />}
      {pages.drawing ? <p class="mp-pages__drawing">{t('pages.drawing')}</p> : null}

      <OverlayPositioner
        headingId="tool.add-header-footer.ui.header.position"
        placement={headerPlacement}
        onPlacementChange={setHeaderPlacement}
        page={preview}
        extent={BAND_EXTENT}
        markerShape="content"
        sampleText={headerOn ? sampleOf(headerText) : undefined}
        controls={BAND_CONTROLS}
        disabled={run.running || !headerOn}
      >
        <label class="mp-overlay__option">
          <input
            type="checkbox"
            checked={headerOn}
            disabled={run.running}
            onChange={() => setHeaderOn(!headerOn)}
          />
          <span class="mp-overlay__label">{t('tool.add-header-footer.ui.header.enabled')}</span>
        </label>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.add-header-footer.ui.header.label')}</span>
          <input
            type="text"
            value={headerText}
            placeholder={t('tool.add-header-footer.ui.header.placeholder')}
            disabled={run.running || !headerOn}
            onInput={(event) => setHeaderText(textFrom(event, headerText))}
          />
        </label>
      </OverlayPositioner>

      <OverlayPositioner
        headingId="tool.add-header-footer.ui.footer.position"
        placement={footerPlacement}
        onPlacementChange={setFooterPlacement}
        page={preview}
        extent={BAND_EXTENT}
        markerShape="content"
        sampleText={footerOn ? sampleOf(footerText) : undefined}
        controls={BAND_CONTROLS}
        disabled={run.running || !footerOn}
      >
        <label class="mp-overlay__option">
          <input
            type="checkbox"
            checked={footerOn}
            disabled={run.running}
            onChange={() => setFooterOn(!footerOn)}
          />
          <span class="mp-overlay__label">{t('tool.add-header-footer.ui.footer.enabled')}</span>
        </label>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.add-header-footer.ui.footer.label')}</span>
          <input
            type="text"
            value={footerText}
            disabled={run.running || !footerOn}
            onInput={(event) => setFooterText(textFrom(event, footerText))}
          />
        </label>
      </OverlayPositioner>

      <section class="mp-overlay__fields">
        <h3 class="mp-overlay__legend">{t('tool.add-header-footer.ui.tokens.heading')}</h3>
        <ul class="mp-overlay__tokens">
          {TOKEN_NAMES.map((token) => (
            <li key={token}>{t(tokenHintId(token), { token: tokenLiteral(token) })}</li>
          ))}
        </ul>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.add-header-footer.ui.date.label')}</span>
          <input
            type="text"
            value={date}
            disabled={run.running}
            onInput={(event) => setDate(textFrom(event, date))}
          />
        </label>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.add-header-footer.ui.start-at')}</span>
          <input
            type="number"
            step={1}
            value={startAt}
            disabled={run.running}
            onInput={(event) => setStartAt(numberFrom(event, startAt))}
          />
        </label>

        <label class="mp-overlay__field">
          <span class="mp-overlay__label">{t('tool.add-header-footer.ui.font-size')}</span>
          <input
            type="number"
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            step={1}
            value={fontSizePt}
            disabled={run.running}
            onInput={(event) => setFontSizePt(numberFrom(event, fontSizePt))}
          />
        </label>
      </section>

      {bands.length > 0 ? null : (
        <p class="mp-overlay__note">{t('tool.add-header-footer.ui.none')}</p>
      )}

      <PageSelector
        pageCount={pages.pageCount}
        thumbnails={pages.thumbnails}
        selection={shown}
        onSelectionChange={onSelectionChange}
        headingId={toolSelectionHeadingId(toolId)}
        disabled={run.running}
      />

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
