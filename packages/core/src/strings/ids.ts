/**
 * Every user-facing string in MisterPDF is keyed by one of these identifiers — UI-11,
 * MNT-04.
 *
 * No user-facing text is written inline anywhere else. A lint rule fails the build on
 * sentence-shaped literals outside this directory, and the reason is not tidiness: UI-11
 * requires that Urdu can be added without a code change. That only holds if the catalogue
 * is the single place text lives, so a component takes a `StringId` and never a sentence.
 *
 * Several of the unions below are built from the error taxonomy with template literal
 * types. That is deliberate: adding a format or an input expectation produces a missing
 * catalogue key, which is a compile error in `en.ts`, so a new enumerated value cannot
 * ship without the words to describe it.
 */

import type {
  DocumentFeature,
  EngineRefusal,
  FormatId,
  InputExpectation,
  NetworkPhase,
  UnauthorizedReason,
} from '../errors/kinds.js';
import type { OverlayAnchor } from '../layout/placement.js';
import type { ToolCategory } from '../registry/categories.js';
import type { ToolContentStringId, ToolUiStringId } from '../registry/content.js';

/** Cause and corrective action for each error kind (UI-10). */
export type ErrorStringId =
  | 'error.invalid-input.cause'
  | 'error.invalid-input.action'
  | 'error.unsupported-format.cause'
  | 'error.unsupported-format.cause-unknown'
  | 'error.unsupported-format.action'
  | `error.unsupported-format.cause-feature.${DocumentFeature}`
  | 'error.unsupported-format.action-feature'
  | 'error.file-too-large.cause'
  | 'error.file-too-large.action'
  | 'error.password-required.cause'
  | 'error.password-required.action'
  | 'error.password-incorrect.cause'
  | 'error.password-incorrect.action'
  | 'error.corrupt-document.cause'
  | 'error.corrupt-document.action'
  | 'error.out-of-memory.cause'
  | 'error.out-of-memory.action'
  | 'error.timeout.cause'
  | 'error.timeout.action'
  | 'error.rate-limited.cause'
  | 'error.rate-limited.action'
  | 'error.quota-exceeded.cause'
  | 'error.quota-exceeded.action-anonymous'
  | 'error.quota-exceeded.action-account'
  | 'error.engine-failure.cause'
  | 'error.engine-failure.action'
  | `error.engine-failure.cause.${EngineRefusal}`
  | 'error.engine-failure.action-refused'
  | 'error.network-failure.cause'
  | 'error.network-failure.action'
  | `error.unauthorized.cause.${UnauthorizedReason}`
  | `error.unauthorized.action.${UnauthorizedReason}`
  | 'error.internal.cause'
  | 'error.internal.action';

/** Human labels for enumerated values that appear inside a message. */
export type LabelStringId =
  | `label.input.${InputExpectation}`
  | `label.format.${FormatId}`
  | `label.network-phase.${NetworkPhase}`;

/**
 * Quantities with their units. Separate entries per plural category, because "1 seconds"
 * is the sort of thing a utility gets wrong in front of millions of people.
 */
export type UnitStringId =
  | 'unit.megabytes'
  | 'unit.kilobytes'
  | 'unit.seconds.one'
  | 'unit.seconds.other'
  | 'unit.minutes.one'
  | 'unit.minutes.other';

/** Joining a list of values into prose. Both are language-dependent. */
export type ListStringId = 'list.separator' | 'list.final-separator';

/**
 * The explanatory content of a tool route — FR-502, FR-503.
 *
 * Re-exported rather than written here, because the field list belongs with the registry:
 * `TOOL_CONTENT_SUFFIXES` in `../registry/content.ts` is the one statement of what a route
 * carries, and this union is `tool.${RegisteredToolId}.${ToolContentSuffix}` built from it.
 * Adding a suffix there produces a missing key per tool and `en.ts` stops compiling until
 * the words exist; adding a tool produces twenty of them. That is the intended pressure.
 * FR-502 requires each route to carry unique explanatory content "of substance sufficient to
 * satisfy advertising network content policy", and a route shipped with a heading and
 * nothing else is the failure mode: it passes review, reads as finished, and gets the
 * advertising property rejected months later for thin content.
 *
 * This is also why page copy is in the catalogue rather than in the route template. A
 * `<title>` and a meta description are user-facing text, and UI-11 requires Urdu to be
 * addable without a code change — which does not hold if half the words a visitor reads
 * live in markup. `toolStringId` is how a route reads one of these without a cast.
 *
 * It was twenty hand-written union members until the registry needed the same list: the
 * route template, this union and the registry's own content test each held a copy, and the
 * copies are what let a key be added to one of them and missed in the others.
 */
export type { ToolContentStringId, ToolUiStringId };

/**
 * The front page, which is the tools index — DC-03, FR-503.
 *
 * Four keys, and they close a stopgap rather than inventing a voice. The index used to
 * borrow the first registry entry's title and meta description, so Merge PDF's words stood
 * in for the site's: the page was indexed under a tool's own search-result title, competing
 * with the route that owns it. That was tolerable while the index was a list of two links
 * and stops being tolerable now that it groups forty-one tools by category.
 *
 * Deliberately plain. Tool routes are where visitors arrive from a search engine (DC-02,
 * FR-502) and where the explanatory content belongs; an index that repeated it would be
 * competing with its own routes for the same keywords.
 */
export type SiteStringId =
  | 'site.title'
  | 'site.meta-description'
  | 'site.heading'
  | 'site.summary'
  | 'site.tier.client'
  | 'site.tier.server'
  | 'site.handling-link'
  | ConsentStringId
  | HandlingStringId;

/**
 * The page that says, per tool, where a file is processed — DP-02.
 *
 * The client-side claim is the product's principal differentiator and is true for the client
 * tier only, so the page states it per tier and lists every tool under the one that is true
 * for it. The tools and the counts come from the registry; no sentence here names a tool or a
 * number, so a tool moving tier moves on the page without an edit.
 */
export type HandlingStringId =
  | 'handling.title'
  | 'handling.meta-description'
  | 'handling.heading'
  | 'handling.summary'
  | 'handling.client.heading'
  | 'handling.client.body'
  | 'handling.server.heading'
  | 'handling.server.body'
  | 'handling.analytics.heading'
  | 'handling.analytics.body';

/**
 * The analytics consent notice — FR-723, DP-05.
 *
 * Shown only where the visitor's jurisdiction requires consent and they have not answered.
 * Plain about what is asked for, and about what is not: the essential run counts are
 * collected either way, which the notice says, and no file is involved in any of it, which
 * is the thing a visitor to this product most needs to hear.
 */
export type ConsentStringId =
  | 'consent.label'
  | 'consent.message'
  | 'consent.accept'
  | 'consent.decline';

/**
 * The name of each category the tools index groups by — DC-03, UI-11.
 *
 * Built from `ToolCategory`, so a category added to the taxonomy stops `en.ts` compiling
 * until it has a name. A heading on the index is user-facing text like any other, and a
 * category label written into the index template is the one piece of navigation that would
 * never be translated.
 */
export type CategoryStringId = `category.${ToolCategory}.name`;

/**
 * The interface itself, where it does not change with the operation — D-16, UI-11.
 *
 * Shared across every tool, and the comment this one replaces claimed that of the whole
 * interface: "the words do not change with the operation, and thirty copies of 'Download' is
 * thirty chances for one of them to go untranslated". The second half of that is right and is
 * why this group exists. The first half was false of five of its members —
 * `selection.heading` was "Files to merge" on every route, `result.summary` was "Merged
 * {count} files into one document", and `progress.stage.assemble` was singular on a tool that
 * builds many files — which is what D-16 was raised about.
 *
 * Those moved to `ToolUiStringId`, derived per tool. What is left is the text that describes
 * a *component's* mechanics rather than the operation it is serving: a file is removed the
 * same way, a run is cancelled the same way, and a download is a download. The test is
 * whether the sentence names what the tool does to the document. "Move up" does not. "Files
 * to merge" does.
 */
export type UiStringId =
  // Intake (UI-02): drag-and-drop, the picker, and paste from the clipboard.
  | 'intake.heading'
  | 'intake.drop-prompt'
  | 'intake.browse'
  | 'intake.paste-hint'
  | 'intake.accepted-formats'
  // The same three lines for a route that does not take only PDFs. Pictures only is JPG to
  // PDF and Scan to PDF; PDF plus a picture is Add Watermark and Sign PDF, where the picture is
  // the watermark or the signature, and optional. The format line names the formats the registry entry lists,
  // and is also what upload intake uses.
  | 'intake.heading.images'
  | 'intake.heading.mixed'
  | 'intake.drop-prompt.images'
  | 'intake.drop-prompt.mixed'
  | 'intake.heading.one'
  | 'intake.drop-prompt.one'
  | 'intake.browse.one'
  | 'intake.heading.image'
  | 'intake.drop-prompt.image'
  | 'intake.heading.file'
  | 'intake.drop-prompt.file'
  | 'intake.accepted-formats.list'
  // UI-09: a persistent indicator that the file is not uploaded. Persistent means it is
  // in the pre-rendered document, not drawn once processing starts.
  //
  // Two notices, chosen by the registry entry's tier, because UI-09's indicator must not
  // appear on a route where it would be false and FR-200 requires the opposite disclosure:
  // a server-tier route has to say that the file *is* uploaded. The route template rendered
  // the client notice unconditionally until a server-tier entry was put through it and the
  // generated page claimed nothing was uploaded about a conversion that uploads.
  | 'intake.no-upload-notice'
  | 'intake.upload-notice'
  // DC-01: the route is a complete document before any script runs, so a visitor with
  // JavaScript off reads the whole page. What they cannot do is use the tool, and saying
  // why turns the limitation into the differentiator rather than a dead end.
  | 'intake.no-script'
  // Intake on a server-tier route (FR-200, FR-220). One file, of the formats the registry
  // lists, so the words are singular and the format line is built from the entry rather than
  // saying "PDF files only" over a Word converter.
  | 'intake.upload.heading'
  | 'intake.upload.drop-prompt'
  | 'intake.upload.browse'
  // The selected files: how many, how they are reordered, how one is taken out. The heading
  // over them is per tool, because it is the one line that names the operation.
  | 'selection.count.one'
  | 'selection.count.other'
  | 'selection.reorder-hint'
  | 'selection.needs-more'
  | 'selection.move-up'
  | 'selection.move-down'
  | 'selection.remove'
  | 'selection.clear'
  | 'selection.position'
  // The page grid (FR-103 to FR-106). Four tools show a document's pages and ask the user to
  // choose among them, and every word here describes the grid rather than the operation: the
  // heading above it is per tool and arrives as a prop, exactly as the selection list's does.
  // `page-label` is the accessible name of one page's button, which is the whole of UI-07 for
  // this component — a grid of pictures with no names is the classic way to fail it.
  | 'pages.chosen.one'
  | 'pages.chosen.other'
  | 'pages.select-hint'
  | 'pages.page-label'
  | 'pages.select-all'
  | 'pages.invert'
  | 'pages.clear'
  | 'pages.drawing'
  // The ordering grid (FR-105). Still shared: moving a page back is moving a page back, and
  // the heading that names the operation arrives as a prop like the selector's.
  | 'pages.arrange-hint'
  | 'pages.at-position'
  | 'pages.move-back'
  | 'pages.move-forward'
  // Rejections at intake, which are taxonomy errors rendered the same way as any other
  // failure. These are the labels around them, not the messages themselves.
  | 'rejection.heading'
  | 'rejection.dismiss'
  // Running (UI-04). Only the reading stage is here: what is being done to the pages and
  // what is being built are per tool.
  | 'action.cancel'
  | 'progress.stage.load'
  | 'progress.count'
  | 'progress.working'
  | 'progress.cancelled'
  // A server job's stages (FR-222, FR-224). Sending, waiting and fetching are the mechanics
  // of any upload; the stage in between names the operation and is the tool's own
  // `progress.stage.process`. Waiting has three forms because "0 files ahead of yours" is a
  // sentence nobody should read.
  | 'job.stage.upload'
  | 'job.stage.queued.none'
  | 'job.stage.queued.one'
  | 'job.stage.queued.other'
  | 'job.stage.download'
  | 'job.stage.pages'
  | 'job.cancelled'
  // The other ways the upload island takes an input, where a tool's mount offers them
  // (FR-207): markup pasted in, or a web address. They name the input, never the operation.
  | 'upload.mode.heading'
  | 'upload.mode.file'
  | 'upload.mode.markup'
  | 'upload.mode.address'
  | 'upload.markup.label'
  | 'upload.markup.hint.none'
  | 'upload.markup.hint.sites'
  | 'upload.address.label'
  | 'upload.address.hint'
  // The overlay positioner (FR-107 to FR-110). Four tools put something onto a page and all
  // four ask where, with the same controls: a picture of the page, nine points to anchor to,
  // two offsets, and the three ways a mark is drawn. Every word here describes the control
  // rather than the operation — "Move right" does not name what is being moved — so the
  // heading above it is per tool and arrives as a prop, exactly as the page grid's does.
  //
  // The nine anchor labels are derived from `OverlayAnchor`, so a tenth anchor would stop
  // `en.ts` compiling until it had a name. The same device the format and expectation labels
  // use, and for the same reason: an enumerated value cannot ship without the words for it.
  | `overlay.anchor.${OverlayAnchor}`
  | 'overlay.anchor.heading'
  | 'overlay.preview.heading'
  | 'overlay.preview.pending'
  | 'overlay.offset.heading'
  | 'overlay.offset.x'
  | 'overlay.offset.y'
  | 'overlay.opacity'
  | 'overlay.rotation'
  | 'overlay.scale'
  | 'overlay.reset'
  // The signature pad (FR-118). Shared rather than Sign's, because none of it names the
  // operation: a place to draw, a way to start again, and the alternative for anybody who cannot
  // draw with a pointer — which UI-07 requires to exist and to be said.
  | 'signature-pad.label'
  | 'signature-pad.hint'
  | 'signature-pad.clear'
  | 'signature-pad.alternative'
  // The region drawer (FR-122). Shared for the signature pad's reason: none of it names the
  // operation. The whole-page control is UI-07's alternative to dragging, which a keyboard
  // cannot do.
  | 'region-drawer.label'
  | 'region-drawer.remove'
  | 'region-drawer.whole-page'
  // Results (UI-05, FR-504). The heading and the sentence are per tool; these are the
  // controls, which are the same controls everywhere.
  | 'result.download'
  | 'result.download-all'
  | 'result.start-over';

/**
 * Split PDF's own vocabulary — FR-102, UI-11, D-16.
 *
 * The third group, and D-16 asked for two. It is worth saying why there are three rather
 * than quietly having three.
 *
 * Two of these groups are about *slots*: `UiStringId` is the words a shared component renders
 * identically for every tool, and `ToolUiStringId` is the words a shared component renders
 * differently per tool. Both are products — every tool has every key — because every tool has
 * those components. This group is neither. It is one tool's options form: three ways to
 * divide a document, the inputs each one needs, and how the pieces come back. Merge has no
 * analogue, a rotate tool will have none, and forcing `tool.merge-pdf.ui.mode.bookmarks` into
 * existence to make the shape uniform would be inventing a sentence to satisfy a type.
 *
 * So the rule the three groups follow is not "two groups" but the namespace: anything
 * specific to one tool is keyed under `tool.<id>.`, and whether it is a product depends on
 * whether the component rendering it is shared. These keys were `split.*`, a parallel
 * top-level group that read like a second shared namespace; under `tool.split-pdf.ui.*` they
 * read as what they are.
 *
 * Two of them override a shared default rather than filling a gap, which is the mechanism
 * that lets this group stay small: `ResultDelivery` takes its words as props, so a tool with
 * a better word for its own route supplies one and every other tool keeps the shared
 * sentence. Split's "Download all" says no ZIP because split's archive is a delivery option
 * the user already chose; the shared "Download all as a ZIP" is right for the default, which
 * packs one.
 */
export type SplitUiStringId =
  // How to divide it — the three modes FR-102 names.
  | 'tool.split-pdf.ui.mode.heading'
  | 'tool.split-pdf.ui.mode.ranges'
  | 'tool.split-pdf.ui.mode.ranges.hint'
  | 'tool.split-pdf.ui.mode.interval'
  | 'tool.split-pdf.ui.mode.interval.hint'
  | 'tool.split-pdf.ui.mode.bookmarks'
  | 'tool.split-pdf.ui.mode.bookmarks.hint'
  // The inputs each mode needs. A range list is typed, an interval is a number, and
  // bookmarks need nothing.
  | 'tool.split-pdf.ui.ranges.label'
  | 'tool.split-pdf.ui.ranges.example'
  | 'tool.split-pdf.ui.interval.label'
  // How the results come back (UI-05): separate downloads, or one archive.
  | 'tool.split-pdf.ui.delivery.heading'
  | 'tool.split-pdf.ui.delivery.files'
  | 'tool.split-pdf.ui.delivery.archive'
  // The third summary. One archive, one piece, or several: the first is the one no other
  // tool has, because no other tool offers the choice that produces it.
  | 'tool.split-pdf.ui.result.summary.archive'
  // Overrides of a shared control, for the reason in the heading above.
  | 'tool.split-pdf.ui.result.download-all'
  | 'tool.split-pdf.ui.result.start-over';

/**
 * Extract pages' own form — FR-104, D-16.
 *
 * The same third group split's vocabulary belongs to, and the same justification: a choice
 * between one document and one per page has no counterpart on Remove, Organize or Rotate, so
 * forcing `tool.rotate-pages.ui.output.single` into existence to make the shape uniform would
 * be inventing a sentence to satisfy a type.
 */
export type ExtractUiStringId =
  | 'tool.extract-pages.ui.output.heading'
  | 'tool.extract-pages.ui.output.single'
  | 'tool.extract-pages.ui.output.single.hint'
  | 'tool.extract-pages.ui.output.separate'
  | 'tool.extract-pages.ui.output.separate.hint'
  | 'tool.extract-pages.ui.delivery.heading'
  | 'tool.extract-pages.ui.delivery.files'
  | 'tool.extract-pages.ui.delivery.archive';

/**
 * Rotate PDF's own form — FR-106, D-16.
 *
 * Three labels and a heading. "Turn left" rather than "90 degrees anticlockwise", because the
 * rotation is relative to how the page is facing now, so turning left is literally what the
 * user sees happen.
 */
export type RotateUiStringId =
  | 'tool.rotate-pages.ui.turn.heading'
  | 'tool.rotate-pages.ui.turn.left'
  | 'tool.rotate-pages.ui.turn.right'
  | 'tool.rotate-pages.ui.turn.half';

/**
 * Crop PDF's own form — FR-107, D-16.
 *
 * The same third group split's and rotate's vocabularies belong to. Two headings rather than
 * one, which is the thing Batch B adds to the pattern: every one of these four routes asks
 * two separate questions — which pages, and where on them — so the page grid's heading fills
 * the shared `ui.selection.heading` slot and the positioner's heading is the tool's own.
 *
 * The size and nudge fields are fractions of the page rather than points, because the box is
 * (see `layout/placement.ts`), and a document of mixed page sizes is the reason.
 */
export type CropUiStringId =
  | 'tool.crop-pdf.ui.region.heading'
  | 'tool.crop-pdf.ui.size.heading'
  | 'tool.crop-pdf.ui.size.width'
  | 'tool.crop-pdf.ui.size.height'
  | 'tool.crop-pdf.ui.nudge.x'
  | 'tool.crop-pdf.ui.nudge.y'
  // The warning that keeps this tool honest. A crop hides content rather than removing it,
  // and a person cropping an address off a document needs to be told so before they send it
  // on — FR-122 is the tool for removing, and it is safety-critical.
  | 'tool.crop-pdf.ui.not-redaction';

/**
 * Add page numbers' own form — FR-108, D-16, UI-11.
 *
 * The four formats FR-108 asks for are here as **pairs**: a label somebody reads while
 * choosing, and a template that is drawn into their document. The second is the unusual one
 * and is the point — "Page 3 of 10" contains two English words that end up inside the output
 * file, where no translation could ever reach them if the tool assembled the sentence itself.
 * So the tool takes a template, the catalogue holds it, and a translator who changes
 * `format.page-of-total.template` changes what appears on the page.
 *
 * `{n}` and `{total}` are substituted by the tool. A translator moves them; they are not
 * words.
 */
export type PageNumbersUiStringId =
  | 'tool.add-page-numbers.ui.position.heading'
  | 'tool.add-page-numbers.ui.format.heading'
  | 'tool.add-page-numbers.ui.format.plain'
  | 'tool.add-page-numbers.ui.format.plain.template'
  | 'tool.add-page-numbers.ui.format.of-total'
  | 'tool.add-page-numbers.ui.format.of-total.template'
  | 'tool.add-page-numbers.ui.format.page-number'
  | 'tool.add-page-numbers.ui.format.page-number.template'
  | 'tool.add-page-numbers.ui.format.page-of-total'
  | 'tool.add-page-numbers.ui.format.page-of-total.template'
  | 'tool.add-page-numbers.ui.start-at'
  | 'tool.add-page-numbers.ui.font-size';

/**
 * Add watermark's own form — FR-109, D-16.
 *
 * Its own group because none of it has a counterpart elsewhere: a choice between words and a
 * picture, the picture itself, and a grid. Forcing `tool.crop-pdf.ui.tiling.columns` into
 * existence to make the shape uniform would be inventing a sentence to satisfy a type.
 *
 * `not-security` is the honest note, and it is the watermark equivalent of crop's: a mark
 * drawn on top of a page can be taken off again by anybody with an editor, because the content
 * underneath is untouched. Somebody marking a document DRAFT before sending it out should know
 * that it deters reuse and does not prevent it.
 */
export type WatermarkUiStringId =
  | 'tool.add-watermark.ui.position.heading'
  | 'tool.add-watermark.ui.kind.heading'
  | 'tool.add-watermark.ui.kind.text'
  | 'tool.add-watermark.ui.kind.image'
  | 'tool.add-watermark.ui.text.label'
  | 'tool.add-watermark.ui.text.placeholder'
  | 'tool.add-watermark.ui.font-size'
  | 'tool.add-watermark.ui.image.heading'
  | 'tool.add-watermark.ui.image.prompt'
  | 'tool.add-watermark.ui.image.chosen'
  | 'tool.add-watermark.ui.image.needed'
  | 'tool.add-watermark.ui.tiling.heading'
  | 'tool.add-watermark.ui.tiling.enabled'
  | 'tool.add-watermark.ui.tiling.columns'
  | 'tool.add-watermark.ui.tiling.rows'
  | 'tool.add-watermark.ui.not-security';

/**
 * Add header and footer's own form — FR-110, D-16.
 *
 * Its own group because a header and a footer are this tool's vocabulary and nothing else's.
 * Two bands, each with its own text, its own position and nothing shared but a size.
 *
 * `tokens.*` is the help beside the text boxes, and the token names are **not** in those
 * sentences: each takes a `{token}` parameter the component fills from `TOKEN_NAMES`. A
 * catalogue that spelled `{n}` out would be a catalogue a translator could mistype into a
 * token the expander does not know — which is drawn onto the user's page with the braces
 * still in it.
 *
 * `footer.template` is the one entry here that is not read by a component at all. It is the
 * default footer text, handed to the tool and drawn into the document, which is why "Page"
 * and "of" are in the catalogue rather than in the tool (UI-11).
 */
export type HeaderFooterUiStringId =
  | 'tool.add-header-footer.ui.header.heading'
  | 'tool.add-header-footer.ui.header.enabled'
  | 'tool.add-header-footer.ui.header.label'
  | 'tool.add-header-footer.ui.header.placeholder'
  | 'tool.add-header-footer.ui.header.position'
  | 'tool.add-header-footer.ui.footer.heading'
  | 'tool.add-header-footer.ui.footer.enabled'
  | 'tool.add-header-footer.ui.footer.label'
  | 'tool.add-header-footer.ui.footer.position'
  | 'tool.add-header-footer.ui.footer.template'
  | 'tool.add-header-footer.ui.font-size'
  | 'tool.add-header-footer.ui.start-at'
  | 'tool.add-header-footer.ui.date.label'
  | 'tool.add-header-footer.ui.tokens.heading'
  | 'tool.add-header-footer.ui.tokens.n'
  | 'tool.add-header-footer.ui.tokens.total'
  | 'tool.add-header-footer.ui.tokens.pages'
  | 'tool.add-header-footer.ui.tokens.date'
  | 'tool.add-header-footer.ui.none';

/**
 * JPG to PDF's own form — FR-111, D-16.
 *
 * Its own group because a page size and an orientation are this tool's vocabulary: nothing
 * else in the product puts something onto a sheet it also chose the dimensions of.
 *
 * `orientation.ignored` is the note shown when the page is set to match each image, where
 * orientation has nothing to act on. Saying so is better than greying a control out with no
 * explanation, which leaves the user wondering what they did wrong.
 */
export type JpgToPdfUiStringId =
  | 'tool.jpg-to-pdf.ui.page-size.heading'
  | 'tool.jpg-to-pdf.ui.page-size.a4'
  | 'tool.jpg-to-pdf.ui.page-size.letter'
  | 'tool.jpg-to-pdf.ui.page-size.fit'
  | 'tool.jpg-to-pdf.ui.orientation.heading'
  | 'tool.jpg-to-pdf.ui.orientation.portrait'
  | 'tool.jpg-to-pdf.ui.orientation.landscape'
  | 'tool.jpg-to-pdf.ui.orientation.ignored'
  | 'tool.jpg-to-pdf.ui.margin';

/**
 * PDF to JPG's own vocabulary — FR-112.
 *
 * Resolution is this tool's one substantive choice, and it is the one place in the product
 * where a user's selection can make the run impossible. So three of these keys are about the
 * consequence rather than the control: `resolution.note` explains what DPI buys, and
 * `budget.warning` and `budget.refusal` are the two halves of HW-02 — the first is shown while
 * the choice is still changeable, the second after a refusal has already happened.
 *
 * Keyed under this tool rather than shared, because a sentence naming a resolution in dots per
 * inch has no counterpart on any route that is not rendering pages to images. FR-113 gets its
 * own copies for the same reason — the words are nearly identical and the file extension in
 * them is not, and a shared key would have to interpolate the one thing the user chose.
 */
export type PdfToJpgUiStringId =
  | 'tool.pdf-to-jpg.ui.resolution.heading'
  | 'tool.pdf-to-jpg.ui.resolution.note'
  | 'tool.pdf-to-jpg.ui.resolution.screen'
  | 'tool.pdf-to-jpg.ui.resolution.print'
  | 'tool.pdf-to-jpg.ui.resolution.high'
  | 'tool.pdf-to-jpg.ui.budget.warning'
  | 'tool.pdf-to-jpg.ui.budget.refusal'
  | 'tool.pdf-to-jpg.ui.estimate';

/**
 * Protect PDF's own form — FR-116, D-16, LEG-04.
 *
 * Two passwords and four permissions, which is one tool's vocabulary and nothing else's: no
 * other route in the product asks what a recipient may do with the result.
 *
 * Three of these keys are not controls at all, and they are the ones this group exists for.
 * `owner.note` explains what happens when only one password is given, which is the trap in
 * FR-116 — with AES-256 an empty owner password lets anybody open the document, so an omitted
 * one becomes the user password and the permissions stop being enforceable. `permissions.note`
 * says so in the place the flags are set. `password.unusable` is the refusal for a password
 * beginning with a dash, which the pinned engine cannot carry: a greyed-out button with no
 * explanation is the version of that which leaves somebody retyping a password that was never
 * going to work.
 */
export type ProtectUiStringId =
  | 'tool.protect-pdf.ui.password.heading'
  | 'tool.protect-pdf.ui.password.user'
  | 'tool.protect-pdf.ui.password.user.hint'
  | 'tool.protect-pdf.ui.password.owner'
  | 'tool.protect-pdf.ui.password.owner.note'
  | 'tool.protect-pdf.ui.password.confirm'
  | 'tool.protect-pdf.ui.password.mismatch'
  | 'tool.protect-pdf.ui.password.unusable'
  | 'tool.protect-pdf.ui.password.needed'
  | 'tool.protect-pdf.ui.permissions.heading'
  | 'tool.protect-pdf.ui.permissions.note'
  | 'tool.protect-pdf.ui.permissions.printing'
  | 'tool.protect-pdf.ui.permissions.copying'
  | 'tool.protect-pdf.ui.permissions.modifying'
  | 'tool.protect-pdf.ui.permissions.annotating'
  | 'tool.protect-pdf.ui.encryption.note';

/**
 * Unlock PDF's own form — FR-117, LEG-04.
 *
 * One field and four sentences, and the sentences are the requirement. LEG-04 says the route
 * "shall state that the user must supply the document password and must be authorized to remove
 * protection", which is a statement rather than a control — so it is keyed here, rendered by the
 * island, and `StringCatalogue` makes it impossible for a translation to omit.
 *
 * `no-recovery` is the other half of the same honesty, and it is the one people arrive looking
 * for: somebody who has forgotten the password to their own document will try this tool first,
 * and the kindest thing it can do is say plainly that nothing here can help. Leaving it unsaid
 * would not make the tool more capable; it would make a stranger spend an afternoon on it.
 */
export type UnlockUiStringId =
  | 'tool.unlock-pdf.ui.password.heading'
  | 'tool.unlock-pdf.ui.password.label'
  | 'tool.unlock-pdf.ui.password.hint'
  | 'tool.unlock-pdf.ui.password.needed'
  // LEG-04, in the interface rather than only in the page copy. Both are rendered: the route
  // states it in prose a search engine indexes, and the island states it beside the field.
  | 'tool.unlock-pdf.ui.authorisation'
  | 'tool.unlock-pdf.ui.no-recovery';

/**
 * Flatten PDF's own vocabulary — FR-120.
 *
 * Three words for the three things that can be flattened, and one sentence saying the change
 * cannot be undone. None of it has a counterpart on another route: nothing else in the product
 * offers "the form but not the comments", so this is its own vocabulary rather than a slot every
 * tool fills.
 *
 * `irreversible` is the one that earns its place. Flattening is the only client-tier operation
 * whose output silently loses a capability the input had — the fields stop being fields, and
 * nothing in the resulting file records that they ever were. UI-10 asks for cause and corrective
 * action on a failure; this is the same courtesy before a success nobody can reverse.
 */
export type FlattenUiStringId =
  | 'tool.flatten-pdf.ui.target.heading'
  | 'tool.flatten-pdf.ui.target.everything'
  | 'tool.flatten-pdf.ui.target.form-fields'
  | 'tool.flatten-pdf.ui.target.annotations'
  | 'tool.flatten-pdf.ui.target.note'
  | 'tool.flatten-pdf.ui.irreversible';

/**
 * Edit metadata's own vocabulary — FR-121.
 *
 * Four field labels, two actions, and three sentences. The sentences are where the thinking is:
 * `reading` covers the moment between choosing a file and the fields filling in, which is the one
 * place in the product where the interface waits on a document for something other than a run;
 * `strip.note` says what the strip-all action takes away, because "all" is a promise and a user
 * who expects their dates kept would otherwise find out afterwards; and `keywords.hint` explains
 * that the separator is theirs to choose, which is the only way to make a single keywords box
 * honest about what the format actually stores.
 */
export type MetadataUiStringId =
  | 'tool.edit-metadata.ui.fields.heading'
  | 'tool.edit-metadata.ui.title'
  | 'tool.edit-metadata.ui.author'
  | 'tool.edit-metadata.ui.subject'
  | 'tool.edit-metadata.ui.keywords'
  | 'tool.edit-metadata.ui.keywords.hint'
  | 'tool.edit-metadata.ui.reading'
  | 'tool.edit-metadata.ui.action.write'
  | 'tool.edit-metadata.ui.action.strip'
  | 'tool.edit-metadata.ui.strip.note'
  | 'tool.edit-metadata.ui.unchanged';

/**
 * Fill PDF form's own vocabulary — FR-119.
 *
 * The fields themselves are labelled by the document — each field's own name or the alternate
 * name its author wrote — so what is here is the frame around them: a heading per page, the two
 * markers a field can carry, and the sentences for the states a form can be in. `required` and
 * `read-only` are words rather than an asterisk and a grey box, because UI-07 does not allow a
 * state to be conveyed by colour or a symbol alone. `password.note` exists because a field that
 * hides what is typed suggests the value is protected, and in a PDF it is ordinary text.
 */
export type FillFormUiStringId =
  | 'tool.fill-pdf-form.ui.reading'
  | 'tool.fill-pdf-form.ui.fields.heading'
  | 'tool.fill-pdf-form.ui.page'
  | 'tool.fill-pdf-form.ui.required'
  | 'tool.fill-pdf-form.ui.read-only'
  | 'tool.fill-pdf-form.ui.max-length'
  | 'tool.fill-pdf-form.ui.choose'
  | 'tool.fill-pdf-form.ui.radio.clear'
  | 'tool.fill-pdf-form.ui.password.note'
  | 'tool.fill-pdf-form.ui.unmet.one'
  | 'tool.fill-pdf-form.ui.unmet.other'
  | 'tool.fill-pdf-form.ui.hybrid'
  | 'tool.fill-pdf-form.ui.signature-fields';

/**
 * Sign PDF's own vocabulary — FR-118.
 *
 * Three ways to make a signature, two places to put it, and one sentence that is the reason the
 * route exists in this form: `not-digital`. "Sign" promises more than a picture of a signature
 * delivers, and a person asked to sign something with legal weight needs to read the difference
 * beside the button rather than discover it afterwards.
 */
export type SignUiStringId =
  | 'tool.sign-pdf.ui.reading'
  | 'tool.sign-pdf.ui.method.heading'
  | 'tool.sign-pdf.ui.method.draw'
  | 'tool.sign-pdf.ui.method.type'
  | 'tool.sign-pdf.ui.method.upload'
  | 'tool.sign-pdf.ui.type.label'
  | 'tool.sign-pdf.ui.font-size'
  | 'tool.sign-pdf.ui.upload.prompt'
  | 'tool.sign-pdf.ui.upload.chosen'
  | 'tool.sign-pdf.ui.target.heading'
  | 'tool.sign-pdf.ui.target.page'
  | 'tool.sign-pdf.ui.target.field'
  | 'tool.sign-pdf.ui.field.note'
  | 'tool.sign-pdf.ui.page.label'
  | 'tool.sign-pdf.ui.page.option'
  | 'tool.sign-pdf.ui.position.heading'
  | 'tool.sign-pdf.ui.needed'
  | 'tool.sign-pdf.ui.not-digital';

/** Redact PDF's own vocabulary (FR-122). Not slots: no other tool marks areas for removal. */
export type RedactUiStringId =
  | 'tool.redact-pdf.ui.page.label'
  | 'tool.redact-pdf.ui.page.option'
  | 'tool.redact-pdf.ui.draw.heading'
  | 'tool.redact-pdf.ui.draw.hint'
  | 'tool.redact-pdf.ui.drawing-page'
  | 'tool.redact-pdf.ui.marked.heading'
  | 'tool.redact-pdf.ui.marked.item'
  | 'tool.redact-pdf.ui.marked.none'
  | 'tool.redact-pdf.ui.needed'
  | 'tool.redact-pdf.ui.pictures'
  | 'tool.redact-pdf.ui.not-removed';

/** Compress PDF's own vocabulary (FR-115): the three levels and the size report. */
export type CompressUiStringId =
  | 'tool.compress-pdf.ui.level.heading'
  | 'tool.compress-pdf.ui.level.light'
  | 'tool.compress-pdf.ui.level.light.hint'
  | 'tool.compress-pdf.ui.level.balanced'
  | 'tool.compress-pdf.ui.level.balanced.hint'
  | 'tool.compress-pdf.ui.level.strong'
  | 'tool.compress-pdf.ui.level.strong.hint'
  | 'tool.compress-pdf.ui.note'
  | 'tool.compress-pdf.ui.report.heading'
  | 'tool.compress-pdf.ui.report.original'
  | 'tool.compress-pdf.ui.report.result'
  | 'tool.compress-pdf.ui.report.saved'
  | 'tool.compress-pdf.ui.report.none';

/** Compare PDF's own vocabulary (FR-125): which version is which, and the report's words. */
export type CompareUiStringId =
  | 'tool.compare-pdf.ui.before'
  | 'tool.compare-pdf.ui.after'
  | 'tool.compare-pdf.ui.swap'
  | 'tool.compare-pdf.ui.needed'
  | 'tool.compare-pdf.ui.report.title'
  | 'tool.compare-pdf.ui.report.identical'
  | 'tool.compare-pdf.ui.report.summary'
  | 'tool.compare-pdf.ui.report.page';

/** Scan to PDF's own vocabulary (FR-126, HW-01): the camera, its fallback, the pages and the options. */
export type ScanUiStringId =
  | 'tool.scan-to-pdf.ui.camera.start'
  | 'tool.scan-to-pdf.ui.camera.starting'
  | 'tool.scan-to-pdf.ui.camera.preview'
  | 'tool.scan-to-pdf.ui.camera.hint'
  | 'tool.scan-to-pdf.ui.camera.capture'
  | 'tool.scan-to-pdf.ui.camera.replace'
  | 'tool.scan-to-pdf.ui.camera.done'
  | 'tool.scan-to-pdf.ui.camera.denied'
  | 'tool.scan-to-pdf.ui.camera.unavailable'
  | 'tool.scan-to-pdf.ui.pages.heading'
  | 'tool.scan-to-pdf.ui.pages.item'
  | 'tool.scan-to-pdf.ui.pages.retake'
  | 'tool.scan-to-pdf.ui.needed'
  | 'tool.scan-to-pdf.ui.straighten'
  | 'tool.scan-to-pdf.ui.straighten.hint'
  | 'tool.scan-to-pdf.ui.size.heading'
  | 'tool.scan-to-pdf.ui.size.a4'
  | 'tool.scan-to-pdf.ui.size.letter'
  | 'tool.scan-to-pdf.ui.size.fit';

/**
 * Text a server-tier tool writes into the document it produces, rather than onto the page.
 * Still the catalogue's, because a sheet name is read by the user like any other word.
 */
export type OutputStringId = 'tool.pdf-to-excel.output.sheet-name';

export type StringId =
  | OutputStringId
  | ScanUiStringId
  | CompareUiStringId
  | ErrorStringId
  | LabelStringId
  | UnitStringId
  | ListStringId
  | ToolContentStringId
  | ToolUiStringId
  | CategoryStringId
  | SiteStringId
  | UiStringId
  | SplitUiStringId
  | ExtractUiStringId
  | RotateUiStringId
  | CropUiStringId
  | PageNumbersUiStringId
  | WatermarkUiStringId
  | HeaderFooterUiStringId
  | JpgToPdfUiStringId
  | PdfToJpgUiStringId
  | ProtectUiStringId
  | UnlockUiStringId
  | FlattenUiStringId
  | MetadataUiStringId
  | FillFormUiStringId
  | SignUiStringId
  | RedactUiStringId
  | CompressUiStringId;

/**
 * A complete set of strings for one language.
 *
 * `Record<StringId, string>` is what makes a translation complete by construction: a
 * catalogue missing a key does not compile. Adding Urdu means adding a file that satisfies
 * this type — no code change anywhere else, which is what UI-11 asks for.
 */
export type StringCatalogue = Readonly<Record<StringId, string>>;

/**
 * Values substituted into a template.
 *
 * Every value here is derived from a `ToolError`'s detail, which `forbidden.ts` has
 * already proven free of file content, file names and document metadata — so although
 * this type permits a bare `string`, nothing unsafe can reach it. The renderer is the
 * only producer; callers do not supply parameters.
 */
export type StringParams = Readonly<Record<string, string | number>>;
