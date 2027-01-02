/**
 * English string catalogue.
 *
 * Every message states the cause and the corrective action in plain language, with no
 * codes and no jargon — UI-10. The audience is the anonymous visitor in SRS 2.3: low
 * technical skill, on a phone, who arrived from a search engine to do one thing. They do
 * not know what a cross-reference table is, they cannot act on "error 0x8004", and they
 * will leave rather than puzzle it out.
 *
 * Two rules when editing:
 *
 *   A message says what to do next. "Something went wrong" with no action is not a
 *   message, it is a dead end.
 *
 *   A message never implies the system can do something it must not. FR-117 and LEG-04
 *   are explicit that MisterPDF does not recover or crack passwords, so the wrong-password
 *   text must not read as though trying again differently might get in.
 */

import type { StringCatalogue } from './ids.js';

export const en: StringCatalogue = Object.freeze({
  // --- Input the user gave us -------------------------------------------------------
  'error.invalid-input.cause': "The {expectation} you entered isn't valid.",
  'error.invalid-input.action': 'Check it and enter it again.',

  'error.unsupported-format.cause': "This tool can't work with {detected} files.",
  'error.unsupported-format.cause-unknown': "We couldn't tell what kind of file this is.",
  'error.unsupported-format.action': 'Upload one of these instead: {accepted}.',
  'error.unsupported-format.cause-feature.xfa-form':
    "This PDF is built as an XFA form, a kind of form that this tool can't work with.",
  'error.unsupported-format.cause-feature.no-form-fields':
    "This PDF doesn't have any form fields to fill in.",
  'error.unsupported-format.cause-feature.no-text-layer':
    "This PDF has no text in it to read. Its pages are pictures, as a scanned document's are, and text can only be taken from a PDF whose words can be selected.",
  'error.unsupported-format.cause-feature.expands-beyond-limit':
    'This document unpacks to far more data than its size suggests, so it was not opened.',
  'error.unsupported-format.cause-feature.nesting-too-deep':
    'This document has too many layers nested inside one another to open safely.',
  'error.unsupported-format.cause-feature.document-type-declaration':
    'This document contains a kind of declaration that documents of its type never need.',
  'error.unsupported-format.cause-feature.no-scanned-pages':
    'None of the pages in this PDF is a scan, so there is no text to recognise. Its words can already be selected.',
  'error.unsupported-format.cause-feature.unreadable-scan':
    'The scanned pages in this PDF are damaged, so we could not read the pictures in them. Scanning the pages again usually works.',
  'error.unsupported-format.cause-feature.scanned-document':
    'Every page of this PDF is a scanned picture, so converting it would give you pictures of the pages with no text you could edit. Make it searchable with OCR PDF first, then convert the result.',
  'error.unsupported-format.cause-feature.too-many-pages':
    'This PDF has more pages than we can read for tables in one go. Split it into smaller parts with Split PDF, then convert each part.',
  'error.unsupported-format.cause-feature.no-tables':
    "We didn't find any tables in this PDF, so there is nothing to put in a spreadsheet. Tables that are pictures, as in a scan, can't be read.",
  'error.unsupported-format.action-feature': 'Choose a different document.',

  'error.file-too-large.cause':
    'This file is {actual}, which is larger than the {limit} we can accept.',
  'error.file-too-large.action': 'Try a smaller file, or split it into parts first.',

  // --- The document itself ----------------------------------------------------------
  'error.password-required.cause': 'This document is password-protected.',
  'error.password-required.action': "Enter the document's password to continue.",

  'error.password-incorrect.cause': "That password didn't open the document.",
  // Deliberately closes the door rather than inviting another guess: FR-117 and LEG-04
  // require that the user supply the real password and be authorized to use it.
  'error.password-incorrect.action':
    'It has to be the password the document was protected with. We have no way to recover or bypass it.',

  'error.corrupt-document.cause': "This document is damaged, so it can't be read.",
  'error.corrupt-document.action':
    'Try opening it in another app, saving a fresh copy, and uploading that.',

  // --- Resources, time and limits ----------------------------------------------------
  'error.out-of-memory.cause': 'Your device ran out of memory working on this file.',
  'error.out-of-memory.action': 'Close other tabs and try again, or try a smaller file.',

  'error.timeout.cause': 'This took longer than {limit}, so it was stopped.',
  'error.timeout.action': 'Try again, or try a smaller file.',

  'error.rate-limited.cause': "You've made a lot of requests in a short time.",
  'error.rate-limited.action': 'Wait {wait} and try again.',

  'error.quota-exceeded.cause': "You've used your full allowance.",
  'error.quota-exceeded.action-anonymous':
    'It resets tomorrow. A free account gets you a higher limit.',
  'error.quota-exceeded.action-account':
    'It resets at the start of your next billing period, or you can upgrade for more.',

  // --- Our side -----------------------------------------------------------------------
  'error.engine-failure.cause': 'Something went wrong while processing this document.',
  'error.engine-failure.action':
    "Try again. If it keeps happening, this document may use something we don't handle yet.",
  'error.engine-failure.cause.unsandboxed-outside-container':
    'Chromium may not run unsandboxed outside a container, and this server could not confirm it was running in one.',
  'error.engine-failure.action-refused':
    'This is a problem with how the service is set up, not with your document. Try again later.',

  'error.network-failure.cause': 'The connection dropped while {phase}.',
  'error.network-failure.action': 'Check your connection and try again.',

  'error.internal.cause': 'Something went wrong on our side.',
  'error.internal.action': "Try again in a few minutes. If it keeps happening, tell us.",

  // --- Access -------------------------------------------------------------------------
  'error.unauthorized.cause.missing-credentials': 'You need to be signed in to use this.',
  'error.unauthorized.action.missing-credentials': 'Sign in and try again.',

  'error.unauthorized.cause.invalid-credentials': "We couldn't verify your sign-in.",
  'error.unauthorized.action.invalid-credentials': 'Sign in again.',

  'error.unauthorized.cause.email-unverified': "Your email address hasn't been confirmed yet.",
  'error.unauthorized.action.email-unverified':
    'Open the confirmation link we emailed you, or ask for a new one.',

  'error.unauthorized.cause.entitlement-required':
    "This isn't included in your current plan.",
  'error.unauthorized.action.entitlement-required': 'Upgrade your plan to use it.',

  'error.unauthorized.cause.role-forbidden': "Your account doesn't have permission to do this.",
  'error.unauthorized.action.role-forbidden':
    'Ask an administrator in your organization to do it, or to give you permission.',

  // --- Labels for values that appear inside a message -----------------------------------
  'label.input.page-range': 'page range',
  'label.input.page-selection': 'page selection',
  'label.input.file-selection': 'file selection',
  'label.input.numeric-value': 'number',
  'label.input.web-address': 'web address',
  'label.input.text-value': 'text',
  'label.input.position': 'position',
  'label.input.job-identifier': 'job reference',
  'label.input.download-link': 'download link',
  'label.input.operation': 'operation',

  'label.format.pdf': 'PDF',
  'label.format.docx': 'Word (.docx)',
  'label.format.doc': 'Word (.doc)',
  'label.format.odt': 'OpenDocument text (.odt)',
  'label.format.rtf': 'rich text (.rtf)',
  'label.format.txt': 'plain text (.txt)',
  'label.format.xlsx': 'Excel (.xlsx)',
  'label.format.xls': 'Excel (.xls)',
  'label.format.ods': 'OpenDocument spreadsheet (.ods)',
  'label.format.csv': 'CSV (.csv)',
  'label.format.pptx': 'PowerPoint (.pptx)',
  'label.format.ppt': 'PowerPoint (.ppt)',
  'label.format.odp': 'OpenDocument presentation (.odp)',
  'label.format.jpg': 'JPEG image',
  'label.format.png': 'PNG image',
  'label.format.html': 'web page',
  'label.format.md': 'Markdown',
  'label.format.zip': 'ZIP archive',

  'label.network-phase.upload': 'uploading your file',
  'label.network-phase.download': 'downloading your file',
  'label.network-phase.status-poll': 'checking the progress',
  'label.network-phase.request': 'talking to the server',

  // --- Quantities -----------------------------------------------------------------------
  'unit.megabytes': '{value} MB',
  'unit.kilobytes': '{value} KB',
  'unit.seconds.one': '{value} second',
  'unit.seconds.other': '{value} seconds',
  'unit.minutes.one': '{value} minute',
  'unit.minutes.other': '{value} minutes',

  'list.separator': ', ',
  'list.final-separator': ' or ',

  // --- The interface ------------------------------------------------------------------
  //
  // Shared across every tool, and only where that is true: forty-one copies of "Download"
  // is forty-one chances for one of them to go untranslated (UI-11). The words that name
  // what a tool is doing to the document live under `tool.<id>.ui.*` instead — see D-16,
  // which was raised because "Files to merge" was the heading on every route.

  // Intake (UI-02). All three routes in, named, because a visitor who does not know a
  // page accepts a paste will never try it.
  'intake.heading': 'Add your PDF files',
  'intake.drop-prompt': 'Drag your PDFs here',
  'intake.browse': 'Choose files',
  'intake.paste-hint': 'Or paste a file from your clipboard.',
  'intake.accepted-formats': 'PDF files only.',
  'intake.heading.images': 'Add your pictures',
  'intake.heading.mixed': 'Add your PDF',
  'intake.drop-prompt.images': 'Drag your pictures here',
  // The picture is optional on both routes that take one beside a PDF: a text watermark and a
  // drawn signature need none (`minimumDocuments: 1`), so the words offer it rather than ask.
  'intake.drop-prompt.mixed': 'Drag your PDF here, and a picture if you are using one',
  'intake.accepted-formats.list': 'Accepted: {formats}.',
  // A route that takes one document says so: "Add your PDF files" over a picker that takes one
  // tells the visitor to do something the route will then refuse.
  'intake.heading.one': 'Add your PDF',
  'intake.drop-prompt.one': 'Drag your PDF here',
  'intake.browse.one': 'Choose a file',
  'intake.heading.image': 'Add your picture',
  'intake.drop-prompt.image': 'Drag your picture here',
  // One document that may be a PDF or a picture: neither word alone is true.
  'intake.heading.file': 'Add your file',
  'intake.drop-prompt.file': 'Drag your file here',
  // UI-09, and the product's whole differentiator. In the pre-rendered document, so it is
  // read before anything is chosen rather than appearing once work starts.
  'intake.no-upload-notice': 'Your files are not uploaded. Everything happens on your device.',
  // FR-200's disclosure, for the tiers that cannot keep the file on the device. No retention
  // figure in the words: the period is runtime-configurable (DC-09) and a number written into
  // prose is a number that goes stale silently. The route's own privacy section states it.
  'intake.upload-notice':
    'This tool converts on our server, so your file is uploaded. It is deleted as soon as you have downloaded the result.',
  'intake.upload.heading': 'Add your file',
  'intake.upload.drop-prompt': 'Drag your file here',
  'intake.upload.browse': 'Choose a file',
  'intake.no-script':
    'This tool needs JavaScript switched on, because your files are processed by your own device rather than on a server. Nothing about this page uploads your files.',

  // The selection, and its order (FR-101). The heading over it is per tool.
  'selection.count.one': '{count} file selected',
  'selection.count.other': '{count} files selected',
  'selection.reorder-hint': 'Drag a file to move it. The finished PDF follows this order.',
  // Neutral rather than per tool: "to merge" was the only operation-specific word in it, and
  // a tool whose minimum is one never shows this at all. The alternative was forty-one
  // sentences differing by one verb.
  'selection.needs-more': 'Add one more file.',
  'selection.move-up': 'Move up',
  'selection.move-down': 'Move down',
  'selection.remove': 'Remove',
  'selection.clear': 'Remove all',
  'selection.position': 'Position {position} of {total}',

  // --- The page grid (FR-103 to FR-106) -------------------------------------------------
  //
  // Shared, because none of these sentences names what the tool is doing to the document —
  // the heading over the grid does, and it is per tool (D-16).

  // The plural turns on `total`, not on `count`, because `pages` agrees with the document's
  // length rather than with how much of it is chosen: "0 of 1 page chosen" and "3 of 10 pages
  // chosen" are both right, and keying it the other way produces "1 of 10 page chosen".
  'pages.chosen.one': '{count} of {total} page chosen.',
  'pages.chosen.other': '{count} of {total} pages chosen.',
  // Both the pointer gesture and its keyboard equivalent, because the keyboard one is
  // invisible and the people who need it are the people UI-07 is about. Shift+Enter and
  // Shift+Space carry the same modifier the mouse does, so there is one code path and two
  // ways in.
  'pages.select-hint': 'Press a page to choose it. Hold Shift to choose a run of pages.',
  // The accessible name of one page. A grid of pictures with no names is the classic way to
  // fail WCAG, and the number is what the user counts from — one, not zero.
  'pages.page-label': 'Page {page}',
  'pages.select-all': 'Select all',
  // Not "Invert selection": the shorter one is what fits on a 360px viewport beside two
  // other controls (CON-07), and there is nothing else on the screen it could invert.
  'pages.invert': 'Invert',
  'pages.clear': 'Clear',
  // Shown while the pages are still being drawn. A long document is drawn a page at a time
  // and the grid is usable before it finishes, so this says what is still happening rather
  // than standing in for the grid.
  'pages.drawing': 'Drawing your pages…',

  // The ordering grid (FR-105). Both the drag and the buttons are named, because the buttons
  // are the keyboard path WCAG 2.1 AA requires beside a drag handle that has none (UI-07).
  'pages.arrange-hint': 'Drag a page to move it, or use the arrows on each page.',
  // Both numbers, because either alone is ambiguous in a grid being rearranged: which page
  // this is, and where it now sits.
  'pages.at-position': 'Page {page}, now {position} of {total}',
  // "Back" and "forward" rather than "up" and "down": a grid wraps, so the page before this
  // one may be to its left or at the end of the row above, and only one of those is "up".
  'pages.move-back': 'Move back',
  'pages.move-forward': 'Move forward',

  'rejection.heading': 'Some files were not added',
  'rejection.dismiss': 'Dismiss',

  // Running (UI-04).
  'action.cancel': 'Cancel',
  'progress.stage.load': 'Reading your files',
  'progress.count': '{completed} of {total}',
  'progress.working': 'Working',
  // Cancelling is not a failure, so it does not read like one. The reassurance is the
  // point: the user still has everything they started with.
  'progress.cancelled': 'Stopped. Your files are still here, unchanged.',
  'job.stage.upload': 'Uploading your file',
  'job.stage.queued.none': 'Waiting to start',
  'job.stage.queued.one': 'Waiting to start. 1 file is ahead of yours.',
  'job.stage.queued.other': 'Waiting to start. {position} files are ahead of yours.',
  'job.stage.download': 'Downloading the result',
  // Under the tool's own sentence for the stage, while a page-by-page job reports its count.
  'job.stage.pages': '{completed} of {total} pages done',
  // Not "your files are unchanged": the upload has happened. What is true is that nothing
  // more will come of it, and that the server deletes it on its own schedule (FR-226).
  'job.cancelled': 'Stopped. Your uploaded file will be deleted from our server shortly.',
  // Said plainly, because it decides what the PDF looks like: a page's pictures, styles and
  // fonts are fetched only from the sites listed, and never from anywhere else (SEC-06).
  'upload.mode.heading': 'What to convert',
  'upload.mode.file': 'A file',
  'upload.mode.markup': 'Pasted HTML',
  'upload.mode.address': 'A web address',
  'upload.markup.label': 'Paste or type the HTML',
  'upload.markup.hint.none': 'Pictures, styles and fonts it links to on the web are left out.',
  'upload.markup.hint.sites':
    'Pictures, styles and fonts it links to are included only from {sites}. Anything else is left out.',
  'upload.address.label': 'Address of the page',
  'upload.address.hint': 'Pages can be converted from {sites}.',

  // Results (UI-05). The heading and the sentence about what came out are per tool; these
  // are the controls.
  'result.download': 'Download',
  'result.download-all': 'Download all as a ZIP',
  'result.start-over': 'Start again',

  // --- The site itself (DC-03) ----------------------------------------------------------
  //
  // The index, which is a list of what exists and nothing more. The explanatory content
  // lives on the tool routes, which is where visitors arrive and where FR-502 applies.

  //
  // DP-02: the client-side claim is true for the client tier and false for the server tier,
  // and this page lists both. So it is stated per tier, with the counts read from the
  // registry rather than written here, and each tool on the page is marked with the one
  // that is true for it. "Every tool here runs in your browser" was on this page while it
  // listed the conversions that upload.

  'site.title': 'MisterPDF — free PDF tools, most of them in your browser',
  'site.meta-description':
    'Merge, split, edit and convert PDF files for free, with no sign-up. {clientCount} of the tools run inside your own browser, so those files never leave your device. The {serverCount} conversion tools upload your file and delete it once you have the result.',

  'site.heading': 'Free PDF tools, most of which never upload your file',
  'site.summary':
    'Pick a tool below. {clientCount} of them run inside your own browser, so nothing you open in them is uploaded. The other {serverCount} convert on our server: each is marked, uploads your file, and deletes it once you have the result.',
  'site.tier.client': 'Runs on your device',
  'site.tier.server': 'Uploads to our server',
  'site.handling-link': 'Which tools upload your file, and what happens to it',

  // --- Where each tool processes a file (DP-02) ------------------------------------------
  //
  // No tool is named and no number is written: the tools and the counts come from the
  // registry, so a tool that changes tier changes heading here without an edit. No retention
  // figure either, for the reason given at `intake.upload-notice`.

  'handling.title': 'How each MisterPDF tool handles your files',
  'handling.meta-description':
    'Which MisterPDF tools run in your browser and never upload your file, which convert on our server, and what happens to a file that is uploaded.',
  'handling.heading': 'How each tool handles your files',
  'handling.summary':
    'Most tools here run inside your own browser and never send your file anywhere. A few conversions cannot be done in a browser, so those send your file to our server. Every tool is listed below under the one that is true for it.',
  'handling.client.heading': 'On your device: {count} tools',
  'handling.client.body':
    'These tools run inside your browser, using your own device to do the work. Your file is not uploaded, not stored and not sent to us, so there is no copy of it anywhere for us to delete. Once the page has loaded you can turn off your internet connection, and the tool still works.',
  'handling.server.heading': 'On our server: {count} tools',
  'handling.server.body':
    'These tools send your file to our server, because the conversion cannot run in a browser. It is processed in a sealed space with no internet access. It is deleted as soon as you download the result, and if you never download it, or the conversion fails, an automatic sweep deletes it anyway. We never keep a copy.',
  'handling.analytics.heading': 'What we measure',
  'handling.analytics.body':
    'We count how often each tool is used, how long it took and whether it worked. No file name, file content, document metadata or text from your document is recorded, on any tool.',

  // --- Analytics consent (FR-723) ------------------------------------------------------
  'consent.label': 'Measurement choices',
  'consent.message':
    'We count how often each tool is used and whether it worked, with no identifier and nothing about your files. With your permission we also measure how you found us, which tools you use together and how fast pages load on your device. Your files are never involved either way.',
  'consent.accept': 'Allow measurement',
  'consent.decline': 'Only what is essential',

  // --- Categories (DC-03) ---------------------------------------------------------------
  //
  // The headings the tools index groups by. Named for what a visitor wants done rather than
  // for how the system is built: nobody searching for a way to delete a page thinks of it as
  // "page tree manipulation", and the index is read by someone who arrived for one tool and
  // has a second problem. Empty categories are not rendered, so these exist ahead of the
  // tools in them.

  'category.organise.name': 'Organise pages',
  'category.edit.name': 'Edit and annotate',
  'category.convert.name': 'Convert',
  'category.extract.name': 'Extract content',
  'category.secure.name': 'Protect and redact',
  'category.optimise.name': 'Optimise',
  'category.assist.name': 'AI assistance',

  // --- Merge PDF (FR-101) ---------------------------------------------------------------
  //
  // Route content, keyed per tool. FR-502 requires each route to carry unique explanatory
  // content of substance; FR-503 requires the title and meta description. The audience is
  // the visitor in SRS 2.3 — arrived from a search engine, on a phone, here to do one
  // thing — so the copy answers what they came to ask and not what we find interesting.

  'tool.merge-pdf.title': 'Merge PDF — combine PDFs in your browser | MisterPDF',
  'tool.merge-pdf.meta-description':
    'Combine two or more PDF files into one, in whatever order you choose. Your files never leave your device: merging happens entirely in your browser. Free, no sign-up.',

  'tool.merge-pdf.heading': 'Merge PDF',
  'tool.merge-pdf.summary':
    'Combine two or more PDFs into a single file. Put them in the order you want, then merge. Your files stay on your device.',
  'tool.merge-pdf.action': 'Merge PDFs',

  'tool.merge-pdf.steps.heading': 'How to merge PDF files',
  'tool.merge-pdf.steps.1':
    'Add your PDFs. Drag them onto the page, choose them from your device, or paste them from the clipboard.',
  'tool.merge-pdf.steps.2':
    'Drag the files into the order you want them to appear in the finished document.',
  'tool.merge-pdf.steps.3': 'Press merge, then download the combined PDF.',

  'tool.merge-pdf.about.heading': 'About merging PDFs',
  'tool.merge-pdf.about.body':
    'Merging copies the pages of each file, one after another, into a new document. The pages themselves are not changed: text stays selectable and searchable, images keep the resolution they had, and links inside a page still work. Because nothing is re-encoded, the merged file is roughly the size of the files that went into it. The order you set here is the order the pages appear in, so a cover letter placed first stays first. If you need a different arrangement later, you can merge again from the original files.',

  'tool.merge-pdf.privacy.heading': 'Your files never leave your device',
  'tool.merge-pdf.privacy.body':
    'Merging runs inside your browser and uses your own device to do the work. Nothing is uploaded, nothing is stored, and nothing is sent to us, so there is no copy of your document anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and merge anyway. It still works.',

  'tool.merge-pdf.faq.heading': 'Questions',
  'tool.merge-pdf.faq.1.question': 'How many PDFs can I merge at once?',
  'tool.merge-pdf.faq.1.answer':
    'As many as your device can hold at one time. The files you choose can add up to {limit} in total, which is the point at which a phone starts to run out of memory part-way through. If your files come to more than that, merge them in two passes: combine the first few, then combine that result with the rest.',
  'tool.merge-pdf.faq.2.question': 'Will merging reduce the quality of my PDFs?',
  'tool.merge-pdf.faq.2.answer':
    'No. Pages are copied across exactly as they are, with no recompression, so nothing is lost. Text remains text rather than becoming a picture of text, and images are not reduced.',
  'tool.merge-pdf.faq.3.question': 'Can I merge a password-protected PDF?',
  'tool.merge-pdf.faq.3.answer':
    'Not as it is. A protected PDF has to be unlocked with its password before its pages can be copied, and we have no way to recover or get around a password. Open the file in a PDF reader, enter the password, save an unprotected copy, and merge that instead.',

  // Merge's own interface copy (D-16). Six keys, each one a slot a shared component renders
  // and each one naming the operation: before this they were `selection.heading`,
  // `progress.stage.*` and `result.*`, which is to say they were every route's.
  'tool.merge-pdf.ui.selection.heading': 'Files to merge',
  'tool.merge-pdf.ui.progress.stage.process': 'Copying pages',
  'tool.merge-pdf.ui.progress.stage.assemble': 'Building the finished PDF',
  'tool.merge-pdf.ui.result.heading': 'Your merged PDF is ready',
  // The count is the number of files that went in, and merge always produces exactly one
  // document. The singular is unreachable from the web, where the action stays unavailable
  // below two files, and correct for a programmatic caller merging one (FR-601).
  'tool.merge-pdf.ui.result.summary.one': 'Merged {count} file into one document.',
  'tool.merge-pdf.ui.result.summary.other': 'Merged {count} files into one document.',

  // --- Split PDF, the interface (FR-102) ------------------------------------------------

  // Split's own interface copy (D-16). The same six slots, which is the point: the shape is
  // the product of the tools and the slots, so a new tool produces six missing-key compile
  // errors rather than six of merge's sentences.
  'tool.split-pdf.ui.selection.heading': 'File to split',
  'tool.split-pdf.ui.progress.stage.process': 'Finding the pages',
  'tool.split-pdf.ui.progress.stage.assemble': 'Building your files',
  'tool.split-pdf.ui.result.heading': 'Your files are ready',
  'tool.split-pdf.ui.result.summary.one': 'Split into {count} file.',
  'tool.split-pdf.ui.result.summary.other': 'Split into {count} files.',

  // Split's own vocabulary, which has no counterpart on any other route. See
  // `SplitUiStringId` for why this is a third group rather than six more shared keys.
  'tool.split-pdf.ui.mode.heading': 'How to divide it',
  'tool.split-pdf.ui.mode.ranges': 'By page range',
  'tool.split-pdf.ui.mode.ranges.hint':
    'Give the ranges you want, and you get one PDF for each. Pages you leave out are not included anywhere.',
  'tool.split-pdf.ui.mode.interval': 'Every few pages',
  'tool.split-pdf.ui.mode.interval.hint':
    'Cut the document into equal pieces. The last piece holds whatever is left over.',
  'tool.split-pdf.ui.mode.bookmarks': 'At bookmarks',
  'tool.split-pdf.ui.mode.bookmarks.hint':
    'Cut wherever a top-level bookmark starts, so each chapter becomes its own PDF. Only works on a document that has bookmarks.',

  'tool.split-pdf.ui.ranges.label': 'Page ranges',
  // The example is the whole of the instruction: a format described in words is a format
  // people get wrong, and one shown is one they copy.
  'tool.split-pdf.ui.ranges.example': 'For example: 1-3, 7, 10-12',
  'tool.split-pdf.ui.interval.label': 'Pages per file',

  'tool.split-pdf.ui.delivery.heading': 'How to get the files',
  'tool.split-pdf.ui.delivery.files': 'As separate PDFs',
  'tool.split-pdf.ui.delivery.archive': 'As one ZIP file',

  'tool.split-pdf.ui.result.summary.archive': 'Packed {count} files into one ZIP.',
  // No ZIP in the words: on this route the archive is a delivery option the user has already
  // chosen, so "Download all" means the pieces they asked for. The shared default says "as a
  // ZIP" because packing one is what it does.
  'tool.split-pdf.ui.result.download-all': 'Download all',
  'tool.split-pdf.ui.result.start-over': 'Split another file',

  // --- Split PDF, the route (FR-102) ----------------------------------------------------
  //
  // The same twenty-one keys merge has, because `ToolContentStringId` derives them from
  // the registry: adding `split-pdf` to `TOOL_IDS` stopped this file compiling until the
  // words existed, which is the pressure FR-502 needs. The copy answers what somebody who
  // searched for "split pdf" came to ask, which is not the same set of questions merge's
  // visitor asks — splitting raises "which pages go where" and merge does not.

  'tool.split-pdf.title': 'Split PDF — separate pages in your browser | MisterPDF',
  'tool.split-pdf.meta-description':
    'Split a PDF into separate files by page range, every few pages, or at its bookmarks. Your file never leaves your device. Free, no sign-up.',

  'tool.split-pdf.heading': 'Split PDF',
  'tool.split-pdf.summary':
    'Divide one PDF into several. Choose the page ranges you want, cut every few pages, or split at the bookmarks. Your file stays on your device.',
  'tool.split-pdf.action': 'Split PDF',

  'tool.split-pdf.steps.heading': 'How to split a PDF file',
  'tool.split-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.split-pdf.steps.2':
    'Choose how to divide it: by the page ranges you type, every few pages, or at each bookmark.',
  'tool.split-pdf.steps.3':
    'Press split, then download the files one at a time or all together as a ZIP.',

  'tool.split-pdf.about.heading': 'About splitting PDFs',
  'tool.split-pdf.about.body':
    'Splitting copies pages out of your document into new ones. The pages themselves are not changed: text stays selectable and searchable, images keep the resolution they had, and nothing is re-encoded. Page ranges are counted the way the pages are numbered on screen, starting at one, and both ends are included, so 1-3 gives you a file of three pages. Ranges may be given in any order and the files come back in the order you listed them. Splitting every few pages divides the document into equal pieces, with the last piece holding whatever is left over. Splitting at bookmarks cuts wherever a top-level bookmark begins, which turns a document with chapters into one file per chapter.',

  'tool.split-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.split-pdf.privacy.body':
    'Splitting runs inside your browser and uses your own device to do the work. Nothing is uploaded, nothing is stored, and nothing is sent to us, so there is no copy of your document anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and split anyway. It still works.',

  'tool.split-pdf.faq.heading': 'Questions',
  'tool.split-pdf.faq.1.question': 'Can I pick which pages end up in which file?',
  'tool.split-pdf.faq.1.answer':
    'Yes. Type the ranges you want, separated by commas, and you get one PDF for each range. Pages you leave out are not put anywhere, so you can use this to pull two chapters out of a long report and ignore the rest. A single page is a range of one, written as a bare number.',
  'tool.split-pdf.faq.2.question': 'What if my PDF has no bookmarks?',
  'tool.split-pdf.faq.2.answer':
    'Then splitting at bookmarks has nothing to cut at, and we say so rather than guessing. Many documents have none: bookmarks are added by whoever made the file, and a scan or an export often has none at all. Use page ranges or split every few pages instead.',
  'tool.split-pdf.faq.3.question': 'How large a PDF can I split?',
  'tool.split-pdf.faq.3.answer':
    'Up to {limit}, which is the point at which a phone starts to run out of memory part-way through. Splitting into very many small files is harder on a device than splitting into a few large ones, because every file has to be built before any of them can be saved.',
  // --- Remove pages (FR-103) ------------------------------------------------------------
  //
  // Remove and Extract are complements — deleting eight of ten pages and keeping the other
  // two produce the same document — and they are separate routes because people search for
  // them separately (DC-02). The copy on each has to answer the question that route's visitor
  // actually arrived with, which is why neither mentions the other's gesture.

  'tool.remove-pages.title': 'Remove pages from PDF in your browser | MisterPDF',
  'tool.remove-pages.meta-description':
    'Delete pages from a PDF. Choose the pages you want gone and download the rest. Your file never leaves your device: it all happens in your browser. Free, no sign-up.',

  'tool.remove-pages.heading': 'Remove pages',
  'tool.remove-pages.summary':
    'Delete the pages you do not want. Choose them from the page grid, then download a PDF with everything else kept exactly as it was.',
  'tool.remove-pages.action': 'Remove pages',

  'tool.remove-pages.steps.heading': 'How to delete pages from a PDF',
  'tool.remove-pages.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.remove-pages.steps.2':
    'Press the pages you want to delete. Hold Shift to pick a run of pages at once, or use Invert to keep only the ones you pressed.',
  'tool.remove-pages.steps.3': 'Press remove, then download the PDF without them.',

  'tool.remove-pages.about.heading': 'About removing pages',
  'tool.remove-pages.about.body':
    'The pages you keep are copied into a new document in the order they were already in. Nothing about them changes: text stays selectable and searchable, images keep the resolution they had, and the page sizes are untouched. Because the kept pages are copied rather than the deleted ones erased, the result never contains a half-removed page or a blank where one used to be. You cannot remove every page — a PDF with no pages is a file no reader will open — so if you meant to keep just a few, use Extract pages instead, which asks the question the other way round.',

  'tool.remove-pages.privacy.heading': 'Your file never leaves your device',
  'tool.remove-pages.privacy.body':
    'Deleting pages runs inside your browser and uses your own device to do the work. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and remove pages anyway. It still works.',

  'tool.remove-pages.faq.heading': 'Questions',
  'tool.remove-pages.faq.1.question': 'Can I get the deleted pages back?',
  'tool.remove-pages.faq.1.answer':
    'Not from the file you download — they are genuinely not in it. Your original is untouched on your device, though, so nothing is lost: open it again and remove a different set. Keep the original until you are sure, as you would with any edit you cannot undo.',
  'tool.remove-pages.faq.2.question': 'Why can I not remove all the pages?',
  'tool.remove-pages.faq.2.answer':
    'Because a PDF with no pages in it is not a document any reader will open, so handing you one would be obeying a request you almost certainly did not mean. If you pressed select-all by accident, press Clear and choose again. If you want only a few pages, Extract pages is the tool for that.',
  'tool.remove-pages.faq.3.question': 'Does removing pages make the file smaller?',
  'tool.remove-pages.faq.3.answer':
    'Usually, but not always by as much as you expect. The pages are gone, but a PDF shares things like fonts and images between pages, and anything still used by a page you kept has to stay. A document whose pages all use the same two fonts and one logo will shrink roughly in proportion to the pages removed.',

  // --- Extract pages (FR-104) -----------------------------------------------------------

  'tool.extract-pages.title': 'Extract pages from PDF in your browser | MisterPDF',
  'tool.extract-pages.meta-description':
    'Pull pages out of a PDF as one new file or as a separate file per page. Your document never leaves your device: it all happens in your browser. Free, no sign-up.',

  'tool.extract-pages.heading': 'Extract pages',
  'tool.extract-pages.summary':
    'Pull the pages you want out of a PDF. Get them as one new document, or as a separate file for each page.',
  'tool.extract-pages.action': 'Extract pages',

  'tool.extract-pages.steps.heading': 'How to extract pages from a PDF',
  'tool.extract-pages.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.extract-pages.steps.2':
    'Press the pages you want. Hold Shift to pick a run of pages at once, then choose whether you want one file or one file per page.',
  'tool.extract-pages.steps.3': 'Press extract, then download what comes out.',

  'tool.extract-pages.about.heading': 'About extracting pages',
  'tool.extract-pages.about.body':
    'Extracting copies the pages you chose into a new document and leaves your original alone. The pages come out in the order they appear in the document, whichever order you pressed them in, so pressing page 7 before page 2 still gives you 2 then 7. If you want a different arrangement, use Organize pages on the result. Choosing a separate file per page gives you one PDF for each, named after the page number it came from, so they sort back into order in your downloads folder. Where there are several, you can take them one at a time or as a single ZIP.',

  'tool.extract-pages.privacy.heading': 'Your file never leaves your device',
  'tool.extract-pages.privacy.body':
    'Extracting runs inside your browser and uses your own device to do the work. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and extract anyway. It still works.',

  'tool.extract-pages.faq.heading': 'Questions',
  'tool.extract-pages.faq.1.question': 'What is the difference between this and splitting?',
  'tool.extract-pages.faq.1.answer':
    'Splitting divides a whole document into pieces, so every page ends up somewhere. Extracting takes only the pages you asked for and ignores the rest. If you want chapters, split. If you want pages 3, 8 and 14 out of a report, extract.',
  'tool.extract-pages.faq.2.question': 'Should I choose one file or separate files?',
  'tool.extract-pages.faq.2.answer':
    'One file if the pages belong together — two pages of a contract are still one contract. Separate files if each page is its own thing, such as a batch of invoices or certificates scanned in one pass. Separate files are offered as a ZIP as well, because a browser may ask you to confirm every download otherwise.',
  'tool.extract-pages.faq.3.question': 'How many pages can I extract as separate files?',
  'tool.extract-pages.faq.3.answer':
    'Fewer than you can extract into one document, because every file has to be built and held before any of them can be saved. A few hundred is comfortable on a phone; a few thousand is not. Extracting into one document has no such limit beyond the size of the document itself.',

  // --- Organize pages (FR-105) ----------------------------------------------------------

  'tool.organize-pages.title': 'Organize PDF pages in your browser | MisterPDF',
  'tool.organize-pages.meta-description':
    'Reorder the pages of a PDF by dragging them into place. Your file never leaves your device: rearranging happens in your browser. Free, no sign-up.',

  'tool.organize-pages.heading': 'Organize pages',
  'tool.organize-pages.summary':
    'Put the pages of a PDF in the order you want. Drag them into place, then download the rearranged document.',
  'tool.organize-pages.action': 'Save new order',

  'tool.organize-pages.steps.heading': 'How to reorder PDF pages',
  'tool.organize-pages.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.organize-pages.steps.2':
    'Drag a page to where you want it. Every page keeps its place in the new order, so nothing is dropped and nothing is duplicated.',
  'tool.organize-pages.steps.3': 'Press save, then download the rearranged PDF.',

  'tool.organize-pages.about.heading': 'About reordering pages',
  'tool.organize-pages.about.body':
    'Reordering builds a new document whose pages are the same pages in a different sequence. Every page of the original appears exactly once, which is checked before anything is written: an arrangement that lost a page or repeated one would come back as a document that looks finished and is wrong, and that is worse than being told to try again. The pages themselves are untouched, so text stays selectable, images keep their resolution and page sizes are unchanged. A common use is a double-sided document scanned in two passes, where the odd pages arrive first and the even ones after, and a few drags puts them back into reading order.',

  'tool.organize-pages.privacy.heading': 'Your file never leaves your device',
  'tool.organize-pages.privacy.body':
    'Rearranging runs inside your browser and uses your own device to do the work. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and rearrange anyway. It still works.',

  'tool.organize-pages.faq.heading': 'Questions',
  'tool.organize-pages.faq.1.question': 'Can I delete a page while I am rearranging?',
  'tool.organize-pages.faq.1.answer':
    'Not here. This tool keeps every page and only changes the order, which is what lets it guarantee that nothing is lost. Remove pages is the tool for deleting, and you can use it before or after rearranging.',
  'tool.organize-pages.faq.2.question': 'My scan has all the odd pages then all the even ones. Can this fix it?',
  'tool.organize-pages.faq.2.answer':
    'Yes, and it is one of the main reasons to use it. A document scanned face-up and then face-down arrives as 1, 3, 5 followed by 2, 4, 6. Interleaving them back into reading order is a few drags, and the result is a document that reads properly from start to finish.',
  'tool.organize-pages.faq.3.question': 'Does rearranging change the pages themselves?',
  'tool.organize-pages.faq.3.answer':
    'No. Nothing is re-encoded and nothing is rendered to an image. Text remains text rather than becoming a picture of text, images keep the resolution they had, and the page sizes are exactly as they were. Only the order changes.',

  // --- Rotate PDF (FR-106) --------------------------------------------------------------

  'tool.rotate-pages.title': 'Rotate PDF pages in your browser | MisterPDF',
  'tool.rotate-pages.meta-description':
    'Turn PDF pages 90 degrees at a time, one page or all of them. Your file never leaves your device: rotating happens in your browser. Free, no sign-up.',

  'tool.rotate-pages.heading': 'Rotate PDF',
  'tool.rotate-pages.summary':
    'Turn pages the right way up. Rotate one page, a few, or the whole document, a quarter turn at a time.',
  'tool.rotate-pages.action': 'Rotate pages',

  'tool.rotate-pages.steps.heading': 'How to rotate a PDF',
  'tool.rotate-pages.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.rotate-pages.steps.2':
    'Choose the pages to turn, or leave it set to all of them, then pick which way and how far.',
  'tool.rotate-pages.steps.3': 'Press rotate, then download the corrected PDF.',

  'tool.rotate-pages.about.heading': 'About rotating pages',
  'tool.rotate-pages.about.body':
    'Rotation turns a page relative to the way it is facing now, so pressing right once always turns the page a quarter turn clockwise on screen, whatever it started at. This matters more than it sounds: scanners routinely store a landscape page as a portrait page already turned 90 degrees, which is why so many scanned documents open sideways, and a tool that set the angle outright would turn such a page the wrong way. Only the angle changes. Nothing is re-encoded, no page is rendered to an image, and the file is the same size afterwards, so a scanned document stays exactly as sharp as it was. Pages you did not choose are left untouched.',

  'tool.rotate-pages.privacy.heading': 'Your file never leaves your device',
  'tool.rotate-pages.privacy.body':
    'Rotating runs inside your browser and uses your own device to do the work. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and rotate anyway. It still works.',

  'tool.rotate-pages.faq.heading': 'Questions',
  'tool.rotate-pages.faq.1.question': 'Why does my scan open sideways in the first place?',
  'tool.rotate-pages.faq.1.answer':
    'Because the scanner recorded the page one way round and then noted that it should be displayed another way. Most readers honour that note, but not all of them do, and some printers ignore it entirely. Rotating here changes the note, which is what the readers that misbehave are reading.',
  'tool.rotate-pages.faq.2.question': 'Will rotating reduce the quality of a scanned page?',
  'tool.rotate-pages.faq.2.answer':
    'No. The image inside the page is not touched at all — only the instruction about which way up to show it. The file comes out the same size and a scan stays exactly as sharp as it was. This is why rotating is quick even on a large document.',
  'tool.rotate-pages.faq.3.question': 'Can I turn different pages different ways?',
  'tool.rotate-pages.faq.3.answer':
    'Yes, by rotating twice. Choose the pages that need turning one way and rotate them, then choose the pages that need the other and rotate again. Each run turns the pages you chose relative to where they are, so the second run does not undo the first.',

  // --- Crop PDF (FR-107) ------------------------------------------------------------------

  'tool.crop-pdf.title': 'Crop PDF pages in your browser | MisterPDF',
  'tool.crop-pdf.meta-description':
    'Trim the margins off PDF pages, or keep just one part of them. Your file never leaves your device: cropping happens in your browser. Free, no sign-up.',

  'tool.crop-pdf.heading': 'Crop PDF',
  'tool.crop-pdf.summary':
    'Trim a PDF down to the part you want. Draw the area to keep on a preview of the page, then apply it to one page or the whole document.',
  'tool.crop-pdf.action': 'Crop pages',

  'tool.crop-pdf.steps.heading': 'How to crop a PDF',
  'tool.crop-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.crop-pdf.steps.2':
    'Set the area to keep on the preview, then choose the pages to crop or leave it set to all of them.',
  'tool.crop-pdf.steps.3': 'Press crop, then download the trimmed PDF.',

  'tool.crop-pdf.about.heading': 'About cropping pages',
  'tool.crop-pdf.about.body':
    'Cropping sets a new visible area for a page, which is how you get rid of the wide white margins a scanner leaves, the header a photocopier added, or everything but the one table you actually wanted. The area you choose is stored as a proportion of the page rather than as a fixed measurement, which matters on a document whose pages are not all the same size: a report with an A3 fold-out in the middle is cropped proportionally on every page rather than having the fold-out trimmed down to a corner of itself. Nothing is re-encoded and no page is rendered to an image, so text stays text and a scan stays exactly as sharp as it was. Pages you did not choose are left untouched, and you can crop the same document twice to narrow it further.',

  'tool.crop-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.crop-pdf.privacy.body':
    'Cropping runs inside your browser and uses your own device to do the work. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and crop anyway. It still works.',

  'tool.crop-pdf.faq.heading': 'Questions',
  'tool.crop-pdf.faq.1.question': 'Does cropping delete the part I cut off?',
  // The honest answer, and the most important sentence on this route. A person cropping an
  // address or a signature off a document is about to send it to somebody, and a tool that
  // let them believe the content was gone would have done them real harm.
  'tool.crop-pdf.faq.1.answer':
    'No. Cropping changes which part of the page is shown, and the rest is still inside the file — somebody can recover it by cropping the other way, and text in that area can still be copied out. That is fine for tidying up margins, and it is not good enough for hiding anything. If you need content genuinely gone, use Redact PDF, which removes it from the file rather than hiding it.',
  'tool.crop-pdf.faq.2.question': 'My document has pages of different sizes. Will one box work for all of them?',
  'tool.crop-pdf.faq.2.answer':
    'Yes, because the area you choose is kept as a proportion rather than a measurement. Trimming a tenth off each edge takes a tenth off each edge of every page, whatever size it is, so a document mixing portrait pages with a wide fold-out comes out looking consistent instead of having the fold-out ruined.',
  'tool.crop-pdf.faq.3.question': 'Will cropping make the file smaller?',
  'tool.crop-pdf.faq.3.answer':
    'Barely, and usually not at all. The content that is now outside the visible area is still stored in the file, so the size stays about the same — only the instruction about what to display has changed. Compress PDF is the tool for making a file smaller.',

  // --- Add page numbers (FR-108) ----------------------------------------------------------

  'tool.add-page-numbers.title': 'Add page numbers to a PDF | MisterPDF',
  'tool.add-page-numbers.meta-description':
    'Number the pages of a PDF, starting from any value, in the position and format you choose. Your file never leaves your device. Free, no sign-up.',

  'tool.add-page-numbers.heading': 'Add page numbers',
  'tool.add-page-numbers.summary':
    'Number the pages of a PDF. Choose where the number sits, what it says, and which page counts as the first one.',
  'tool.add-page-numbers.action': 'Add page numbers',

  'tool.add-page-numbers.steps.heading': 'How to add page numbers to a PDF',
  'tool.add-page-numbers.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.add-page-numbers.steps.2':
    'Pick a position on the preview, choose a format, and set the number the first page should get.',
  'tool.add-page-numbers.steps.3': 'Press add page numbers, then download the numbered PDF.',

  'tool.add-page-numbers.about.heading': 'About page numbers',
  'tool.add-page-numbers.about.body':
    'Numbers are drawn onto the pages as real text, in a standard font that every PDF reader already has, so nothing is rendered to an image and the file barely grows even on a long document. You choose the position from a grid of nine points and nudge it from there, which is how you get a number that clears a header your document already has. The starting value exists because documents rarely begin at page one: a report with a cover and a contents page in front of it should have its body numbered from one, and setting the start to one while choosing only the body pages does exactly that. Numbering follows the pages you chose rather than their position in the file, so the first page you selected gets the first number. Pages you did not choose are left completely untouched.',

  'tool.add-page-numbers.privacy.heading': 'Your file never leaves your device',
  'tool.add-page-numbers.privacy.body':
    'Numbering runs inside your browser and uses your own device to do the work. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and add numbers anyway. It still works.',

  'tool.add-page-numbers.faq.heading': 'Questions',
  'tool.add-page-numbers.faq.1.question': 'My document already has a cover page. Can I start numbering at the third page?',
  'tool.add-page-numbers.faq.1.answer':
    'Yes, and it is what the starting value is for. Choose the pages from the third onward and leave the start at one, and the third page of the file becomes page one. The cover and the contents page are left with nothing on them.',
  'tool.add-page-numbers.faq.2.question': 'Can I remove the numbers afterwards?',
  'tool.add-page-numbers.faq.2.answer':
    'Not with this tool. The number becomes part of the page content once it is drawn, in the same way text typed in a word processor becomes part of the document. Keep your original file if you might want to go back, or number a copy.',
  'tool.add-page-numbers.faq.3.question': 'Which languages can the numbers be in?',
  'tool.add-page-numbers.faq.3.answer':
    'Any language written in the Latin alphabet, including the words around the number such as "Page" and "of". Scripts outside it, Urdu and Arabic among them, cannot be drawn with the built-in font this tool uses and are refused rather than drawn as empty boxes. Plain digits work everywhere.',

  // --- Add watermark (FR-109) -------------------------------------------------------------

  'tool.add-watermark.title': 'Add a watermark to a PDF | MisterPDF',
  'tool.add-watermark.meta-description':
    'Stamp text or a logo across the pages of a PDF, at any angle and opacity, tiled or once. Your file never leaves your device. Free, no sign-up.',

  'tool.add-watermark.heading': 'Add watermark',
  'tool.add-watermark.summary':
    'Stamp text or an image across your pages. Set the position, how faint it is, which way it leans, how large it is, and whether it repeats.',
  'tool.add-watermark.action': 'Add watermark',

  'tool.add-watermark.steps.heading': 'How to watermark a PDF',
  'tool.add-watermark.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.add-watermark.steps.2':
    'Type your text or add an image, then set where it goes, how faint it is and whether it repeats.',
  'tool.add-watermark.steps.3': 'Press add watermark, then download the marked PDF.',

  'tool.add-watermark.about.heading': 'About watermarks',
  'tool.add-watermark.about.body':
    'A watermark is drawn on top of the page, over whatever is already there. Text is drawn as real text in a standard font, so it stays crisp at any zoom and adds almost nothing to the file size; an image is embedded once for the whole document and referenced from each page, so marking a long report with a logo does not multiply its weight. Opacity is what makes a watermark readable through rather than over the content, and a faint diagonal across the middle is the arrangement most people are reaching for. Tiling repeats the mark in a grid, which is harder to crop out of a screenshot and is the reason to use it. Everything is measured against each page in turn, so a document mixing page sizes gets a proportionally placed mark on every one rather than one positioned for whichever page came first.',

  'tool.add-watermark.privacy.heading': 'Your file never leaves your device',
  'tool.add-watermark.privacy.body':
    'Watermarking runs inside your browser and uses your own device to do the work. Your document and your logo are not uploaded, not stored, and not sent to us, so there is no copy of either anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and add a watermark anyway. It still works.',

  'tool.add-watermark.faq.heading': 'Questions',
  'tool.add-watermark.faq.1.question': 'Can the watermark be removed by someone else?',
  // The honest answer. A watermark deters reuse; it does not prevent it, and a tool that let
  // somebody believe otherwise about a document they are about to send out would be doing
  // them harm.
  'tool.add-watermark.faq.1.answer':
    'Yes, by anybody with a PDF editor. The mark sits on top of the page and the original content is untouched underneath it, so removing the mark restores what was there. A watermark discourages casual reuse and marks a copy as a draft; it is not a security measure and should not be relied on as one.',
  'tool.add-watermark.faq.2.question': 'What image formats can I use?',
  'tool.add-watermark.faq.2.answer':
    'PNG and JPEG. A PNG with a transparent background is usually what you want for a logo, because the transparency is preserved and the page shows through it. The image is scaled to fit the page and then reduced by the size control, so a large file is no problem.',
  'tool.add-watermark.faq.3.question': 'Why does my text come out as nothing in some languages?',
  'tool.add-watermark.faq.3.answer':
    'The built-in font this tool uses covers the Latin alphabet and no other script, so Urdu, Arabic, Chinese and others cannot be drawn with it. Rather than stamping empty boxes onto your pages, the tool refuses and tells you. An image watermark has no such limit: text set in any script can be saved as a PNG and used that way.',

  // --- Add header and footer (FR-110) -----------------------------------------------------

  'tool.add-header-footer.title': 'Add a header and footer to a PDF | MisterPDF',
  'tool.add-header-footer.meta-description':
    'Put a line of text at the top or bottom of every page of a PDF, with page numbers and the date. Your file never leaves your device. Free, no sign-up.',

  'tool.add-header-footer.heading': 'Add header and footer',
  'tool.add-header-footer.summary':
    'Put a line of text along the top or the bottom of your pages. Include the page number, the total and the date by typing a token.',
  'tool.add-header-footer.action': 'Add header and footer',

  'tool.add-header-footer.steps.heading': 'How to add a header and footer to a PDF',
  'tool.add-header-footer.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.add-header-footer.steps.2':
    'Type the text you want at the top, the bottom, or both, and position each one on the preview.',
  'tool.add-header-footer.steps.3':
    'Press add header and footer, then download the finished PDF.',

  'tool.add-header-footer.about.heading': 'About headers and footers',
  'tool.add-header-footer.about.body':
    'A header and a footer are a line of text along the top and the bottom of each page, and this tool draws them as real text in a standard font that every PDF reader already has, so nothing is rendered to an image and the file barely grows. You can have one or both, and each is positioned independently on the preview, so a footer can sit to the left while the page number sits to the right. Anything you type is drawn exactly as typed, with four exceptions: type a token and the tool fills it in per page. The date is one you supply rather than one the tool reads from a clock, because the tool has no way of knowing which language you want it written in. Pages you did not choose are left completely untouched, which is how you keep a cover page clean.',

  'tool.add-header-footer.privacy.heading': 'Your file never leaves your device',
  'tool.add-header-footer.privacy.body':
    'The work runs inside your browser and uses your own device to do it. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and add a footer anyway. It still works.',

  'tool.add-header-footer.faq.heading': 'Questions',
  'tool.add-header-footer.faq.1.question': 'How do I put the page number in the footer?',
  'tool.add-header-footer.faq.1.answer':
    'Type the page-number token where you want the number to appear, and the tool fills it in on each page. The tokens are listed beside the text box, and you can mix them with your own words, so a footer can read "Page 3 of 10" or just "3" depending on what you type around them.',
  'tool.add-header-footer.faq.2.question': 'Why do I have to type the date myself?',
  'tool.add-header-footer.faq.2.answer':
    'Because the tool cannot know how you want it written. The third of April is 3/4 in most of the world and 4/3 in the United States, and a tool that guessed would be wrong for half the people using it and wrong in a way they would not spot. The field starts with today\u2019s date already in it, so in the usual case there is nothing to do.',
  'tool.add-header-footer.faq.3.question': 'Can I have a different footer on different pages?',
  'tool.add-header-footer.faq.3.answer':
    'Not in one pass, but you can do it in two. Choose the first set of pages, add that footer and download; then add the result back and do the second set. Each run only touches the pages you chose, so the two do not interfere.',

  // --- JPG to PDF (FR-111) ----------------------------------------------------------------

  'tool.jpg-to-pdf.title': 'Convert JPG to PDF in your browser | MisterPDF',
  'tool.jpg-to-pdf.meta-description':
    'Turn photos and screenshots into a single PDF, with the page size, orientation and margin you choose. Your images never leave your device. Free, no sign-up.',

  'tool.jpg-to-pdf.heading': 'JPG to PDF',
  'tool.jpg-to-pdf.summary':
    'Turn one or more images into a PDF, one image to a page, in the order you arrange them. PNG works here too.',
  'tool.jpg-to-pdf.action': 'Convert to PDF',

  'tool.jpg-to-pdf.steps.heading': 'How to convert JPG to PDF',
  'tool.jpg-to-pdf.steps.1':
    'Add your images. Drag them onto the page, choose them from your device, or paste them from the clipboard.',
  'tool.jpg-to-pdf.steps.2':
    'Drag them into the order you want, then choose a page size and how much white space to leave.',
  'tool.jpg-to-pdf.steps.3': 'Press convert to PDF, then download the document.',

  'tool.jpg-to-pdf.about.heading': 'About converting images to PDF',
  'tool.jpg-to-pdf.about.body':
    'Each image becomes one page, in the order you arrange them, and the image itself is stored in the PDF exactly as it arrived rather than being re-encoded, so nothing is lost and the document weighs about what your images weigh. Page size is the choice that matters most. A4 and Letter put every image on a standard sheet, which is what you want if the result will be printed, and an image whose shape does not match the sheet is centred with white space on two sides. Matching each image instead gives every page the shape of the picture on it, which is usually what you want for photographs from a phone, because a phone photograph is a different shape from any sheet of paper. The margin is white space added around the image on every page, measured in points, of which there are 72 to the inch.',

  'tool.jpg-to-pdf.privacy.heading': 'Your images never leave your device',
  'tool.jpg-to-pdf.privacy.body':
    'The conversion runs inside your browser and uses your own device to do the work. Your images are not uploaded, not stored, and not sent to us, so there is no copy of them anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and convert anyway. It still works.',

  'tool.jpg-to-pdf.faq.heading': 'Questions',
  'tool.jpg-to-pdf.faq.1.question': 'Can I use PNG files as well?',
  'tool.jpg-to-pdf.faq.1.answer':
    'Yes. The page is named for JPG because that is what most people search for, but PNG works exactly the same way and you can mix the two in one document. A PNG with a transparent background is placed on white, because a PDF page is paper.',
  'tool.jpg-to-pdf.faq.2.question': 'What order will the pages be in?',
  'tool.jpg-to-pdf.faq.2.answer':
    'The order you arrange them in, which you can change by dragging. Files are listed in the order your device reported them when you added them, and that is not always the order they are named in, so it is worth a glance before you convert.',
  'tool.jpg-to-pdf.faq.3.question': 'Will the images lose quality?',
  'tool.jpg-to-pdf.faq.3.answer':
    'No. A JPEG is copied into the PDF unchanged rather than being decoded and re-encoded, so the picture in the document is the picture you added, to the byte. What can change is how large it appears on the page, which is the page size and margin you chose rather than the image itself.',

  'tool.pdf-to-jpg.title': 'Convert PDF to JPG in your browser | MisterPDF',
  'tool.pdf-to-jpg.meta-description':
    'Turn every page of a PDF into a JPG image, at the resolution you choose. Your file never leaves your device. Free, no sign-up.',

  'tool.pdf-to-jpg.heading': 'PDF to JPG',
  'tool.pdf-to-jpg.summary':
    'Turn the pages of a PDF into JPG images, one image to a page, at a resolution you choose. Pick the pages you want or convert all of them.',
  'tool.pdf-to-jpg.action': 'Convert to JPG',

  'tool.pdf-to-jpg.steps.heading': 'How to convert PDF to JPG',
  'tool.pdf-to-jpg.steps.1':
    'Add your PDF. Drag it onto the page or choose it from your device.',
  'tool.pdf-to-jpg.steps.2':
    'Choose the pages you want and the resolution to render them at.',
  'tool.pdf-to-jpg.steps.3': 'Press convert to JPG, then download the images.',

  'tool.pdf-to-jpg.about.heading': 'About converting PDF pages to images',
  'tool.pdf-to-jpg.about.body':
    'Each page is drawn afresh at the resolution you pick and saved as its own JPG, named after the page it came from, so a twelve-page document becomes twelve files that sort in reading order. Resolution is the choice that matters, and it is a trade rather than a setting with a best value. At 72 dots per inch a page is about the size it would appear on screen, which is right for a preview or a web page and far too coarse to print. At 150 it is readable on paper and is the sensible default for most work. At 300 it is print quality, and it is also four times the pixels of 150 and four times the memory, which is why a long document at 300 can be more than your browser will hold. The estimate under the resolution choice tells you what the whole job will weigh before you start it. Converting a page to an image flattens it: the text becomes pixels, so it can no longer be selected, searched or copied, and that is the point if you want a picture and a loss if you wanted the words.',

  'tool.pdf-to-jpg.privacy.heading': 'Your file never leaves your device',
  'tool.pdf-to-jpg.privacy.body':
    'The pages are rendered inside your browser and use your own device to do the drawing. Your file is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and convert anyway. It still works.',

  'tool.pdf-to-jpg.faq.heading': 'Questions',
  'tool.pdf-to-jpg.faq.1.question': 'Which resolution should I choose?',
  'tool.pdf-to-jpg.faq.1.answer':
    'For anything that will be looked at on a screen, 150 is enough and is the default. Choose 300 if the images will be printed, and 72 if you want small files for a web page and do not need the text to be readable. Higher is not better in itself: it only means more pixels, and four times the pixels is four times the file.',
  'tool.pdf-to-jpg.faq.2.question': 'Why was my conversion refused?',
  'tool.pdf-to-jpg.faq.2.answer':
    'Because the images would not fit in the memory your browser allows a page to use. This happens with long documents at a high resolution, since every page is held until the whole job is finished. Converting fewer pages at a time, or choosing a lower resolution, fixes it. The estimate shown beside the resolution warns you before you start.',
  'tool.pdf-to-jpg.faq.3.question': 'Will I still be able to select the text?',
  'tool.pdf-to-jpg.faq.3.answer':
    'No. An image is pixels, so the text in it cannot be selected, searched or copied by anything that reads the file. If you need the words rather than a picture of them, extract the text instead, or keep the PDF as it is.',

  // --- Protect PDF (FR-116) ----------------------------------------------------------------

  'tool.protect-pdf.title': 'Password protect a PDF in your browser | MisterPDF',
  'tool.protect-pdf.meta-description':
    'Add a password to a PDF with AES-256 encryption, and choose what the recipient may print, copy or change. Your file never leaves your device.',

  'tool.protect-pdf.heading': 'Protect PDF',
  'tool.protect-pdf.summary':
    'Put a password on a PDF with AES-256 encryption, and choose what somebody who opens it is still allowed to do.',
  'tool.protect-pdf.action': 'Protect PDF',

  'tool.protect-pdf.steps.heading': 'How to password protect a PDF',
  'tool.protect-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.protect-pdf.steps.2':
    'Type the password twice, and switch off anything you do not want the recipient to be able to do.',
  'tool.protect-pdf.steps.3': 'Press protect PDF, then download the encrypted file.',

  'tool.protect-pdf.about.heading': 'About protecting a PDF',
  'tool.protect-pdf.about.body':
    'The document is encrypted with AES-256, which is the strongest encryption the PDF format defines and the only one offered here. Older readers also understand 40-bit and 128-bit encryption, and both are broken: the reason they still exist is compatibility with software from before 2008, and a tool that offered you a weaker option would be offering you a worse one. A PDF has two passwords. The one you will think of as the password opens the document. The second, the owner password, opens it and also lifts the restrictions, which is how a document can be readable by anybody and printable by nobody. The permission flags are what the restrictions are: printing, copying text out, changing the content, and adding comments. They are recorded in the file and honoured by readers rather than enforced by the encryption itself, which is the one thing worth understanding before you rely on them.',

  'tool.protect-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.protect-pdf.privacy.body':
    'The encryption runs inside your browser and uses your own device to do the work. Your document and your password are not uploaded, not stored, and not sent to us, so there is no copy of either anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and protect a file anyway. It still works.',

  'tool.protect-pdf.faq.heading': 'Questions',
  'tool.protect-pdf.faq.1.question': 'What happens if I forget the password?',
  'tool.protect-pdf.faq.1.answer':
    'The document cannot be opened, by you or by us. There is no recovery, no reset and no back door, which is what makes the encryption worth having. Write the password down somewhere you trust before you send the file anywhere, and keep the original unprotected copy if you can.',
  'tool.protect-pdf.faq.2.question': 'Can the recipient really not print it if I switch printing off?',
  'tool.protect-pdf.faq.2.answer':
    'Most readers will honour it, and some will not. The permission flags are stored in the document and respected by readers that choose to respect them; the content itself is readable to anything that can open the file. Treat them as a clear instruction rather than as a lock, and do not rely on them for anything that matters.',
  'tool.protect-pdf.faq.3.question': 'Why do I need to give a second password?',
  'tool.protect-pdf.faq.3.answer':
    'You do not have to. If you leave the owner password empty it is set to the same thing as your password, which is what most people want. Give a different one only if you want some people to open the document with full rights and others to open it with the restrictions applied.',

  // --- Unlock PDF (FR-117, LEG-04) ---------------------------------------------------------
  //
  // The one route in the product whose copy is a legal requirement rather than only a content
  // one. LEG-04 asks it to state that the user must supply the password and must be authorised
  // to remove the protection, and the first answered question says what nothing else on the
  // site has to: that a forgotten password cannot be recovered here or anywhere.

  'tool.unlock-pdf.title': 'Remove a PDF password in your browser | MisterPDF',
  'tool.unlock-pdf.meta-description':
    'Remove the password from a PDF you have the password for, so it opens without one. Your file never leaves your device. Free, no sign-up.',

  'tool.unlock-pdf.heading': 'Unlock PDF',
  'tool.unlock-pdf.summary':
    'Remove the password from a PDF you can already open, so it opens without one. You need the password, and you need to be allowed to take it off.',
  'tool.unlock-pdf.action': 'Unlock PDF',

  'tool.unlock-pdf.steps.heading': 'How to remove a password from a PDF',
  'tool.unlock-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.unlock-pdf.steps.2':
    'Type the password the document opens with. The owner password works here too.',
  'tool.unlock-pdf.steps.3': 'Press unlock PDF, then download the file with no password on it.',

  'tool.unlock-pdf.about.heading': 'About removing a password',
  // LEG-04's statement, in the page copy as well as beside the field. Both are deliberate: the
  // route is what a search engine indexes and what somebody reads before they start.
  'tool.unlock-pdf.about.body':
    'This removes encryption from a document you can already open. It needs the password, and it will not work without it: type the wrong one and nothing happens except a message saying so. There is no recovery here, no guessing and no attempt to work a password out, and there is nothing of the sort anywhere else on this site either. You also need to be allowed to do it. A password on a document is somebody saying who may read it, and removing it from a file you were sent in confidence is not something a tool can make acceptable. If the document is not yours, ask whoever it belongs to first. What comes back is the same document with the encryption taken off, so it opens without a password and whatever printing and copying restrictions it carried are gone with it. Either password works, since a PDF owner password opens a document as well as its user password does.',

  'tool.unlock-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.unlock-pdf.privacy.body':
    'The work runs inside your browser and uses your own device to do it. Your document and your password are not uploaded, not stored, and not sent to us, so there is no copy of either anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and unlock a file anyway. It still works.',

  'tool.unlock-pdf.faq.heading': 'Questions',
  'tool.unlock-pdf.faq.1.question': 'I have forgotten the password. Can you open it anyway?',
  'tool.unlock-pdf.faq.1.answer':
    'No, and neither can anybody else. The document is encrypted with the password as part of the key, so without it there is nothing to open: it is not a lock that can be picked but a file that cannot be read. We do not guess passwords, try lists of common ones, or offer a recovery service, and a site that offers you one is either taking your money or taking your document.',
  'tool.unlock-pdf.faq.2.question': 'Which password do I type if the document has two?',
  'tool.unlock-pdf.faq.2.answer':
    'Either. The password you open the document with is the usual one, and the owner password, which lifts the printing and copying restrictions, opens it as well. Whichever you have is the one to type.',
  'tool.unlock-pdf.faq.3.question': 'Does the unlocked file still have the printing restrictions?',
  'tool.unlock-pdf.faq.3.answer':
    'No. The restrictions live in the encryption, so taking the encryption off takes them with it. The result opens without a password and can be printed, copied and edited by anything that reads a PDF, which is worth knowing before you pass it on to somebody.',

  // --- Flatten PDF (FR-120) ----------------------------------------------------------------
  //
  // The copy's job here is one idea the audience does not already have: that a filled form and a
  // flattened one look identical and behave completely differently. Somebody arrives because a
  // form they filled printed blank, or because a colleague moved their signature stamp, and the
  // word "flatten" explains neither. So the summary leads with the symptom rather than the term,
  // and the answered questions carry the warning that the fields stop being fields.

  'tool.flatten-pdf.title': 'Flatten a PDF form in your browser | MisterPDF',
  'tool.flatten-pdf.meta-description':
    'Turn filled form fields, signatures and comments into part of the page, so they print and show the same everywhere. Your file never leaves your device.',

  'tool.flatten-pdf.heading': 'Flatten PDF',
  'tool.flatten-pdf.summary':
    'Make the filled-in values, stamps and comments part of the page itself, so they look the same everywhere and nobody can move or delete them.',
  'tool.flatten-pdf.action': 'Flatten PDF',

  'tool.flatten-pdf.steps.heading': 'How to flatten a PDF',
  'tool.flatten-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.flatten-pdf.steps.2':
    'Choose what to flatten: everything, the form fields alone, or the comments and stamps alone.',
  'tool.flatten-pdf.steps.3':
    'Press flatten PDF, then download the document. Keep the original if you may need to edit it.',

  'tool.flatten-pdf.about.heading': 'About flattening a PDF',
  'tool.flatten-pdf.about.body':
    'A filled form does not really contain the words you typed. It contains boxes, and each box carries its value separately from the page it sits on, which is why a form that looks right on screen can print blank, show nothing in a preview, or lose everything when somebody opens it in a different reader. Signatures, stamps and comments work the same way. Flattening draws all of it into the page, in the position and at the size it appears now, and then takes the boxes away. What is left is an ordinary PDF page that every reader, printer and preview draws identically, and that nobody can edit by clicking on it. This is what to do before you send a completed form on, before you print one that matters, and before you publish a document somebody has signed. It is not reversible, which is the one thing worth being careful about: the boxes do not come back, so keep the original if the answers may still change.',

  'tool.flatten-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.flatten-pdf.privacy.body':
    'The work runs inside your browser and uses your own device to do it. Your document is not uploaded, not stored, and not sent to us, so there is no copy anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and flatten a file anyway. It still works.',

  'tool.flatten-pdf.faq.heading': 'Questions',
  'tool.flatten-pdf.faq.1.question': 'Can I edit the form again afterwards?',
  'tool.flatten-pdf.faq.1.answer':
    'No. The boxes are gone and the answers are part of the page, in the same way the printed words around them are. That is the point of flattening, and it is why the original is worth keeping: if an answer may still change, flatten a copy and send that instead.',
  'tool.flatten-pdf.faq.2.question': 'Why did my filled form print blank?',
  'tool.flatten-pdf.faq.2.answer':
    'Because the values live in the form boxes rather than on the page, and the reader or printer you used did not draw them. Flattening puts them on the page, which is the reliable fix. It is also worth doing before sending a form to anyone whose reader you cannot predict.',
  'tool.flatten-pdf.faq.3.question': 'Does this remove my comments?',
  'tool.flatten-pdf.faq.3.answer':
    'It draws them into the page, so they stay visible and stop being editable. Choose the form fields alone if you would rather keep the comments as comments. Links are left working either way, and anything hidden in the document stays hidden rather than being drawn in.',

  // --- Edit metadata (FR-121) --------------------------------------------------------------
  //
  // Two audiences on one route, and the copy has to serve both without a word of jargon. One has
  // a document whose title bar says "Microsoft Word - final_v3" and wants it to say something
  // else. The other is about to send a document somewhere and has realised it carries their name,
  // their employer's software and the date they really wrote it. The summary speaks to the first
  // and the answered questions to the second, because the second does not know the word
  // "metadata" is what they are looking for.

  'tool.edit-metadata.title': 'Edit PDF metadata in your browser | MisterPDF',
  'tool.edit-metadata.meta-description':
    'Change the title, author, subject and keywords a PDF reports, or remove all of it including the hidden XMP copy. Your file never leaves your device.',

  'tool.edit-metadata.heading': 'Edit PDF metadata',
  'tool.edit-metadata.summary':
    'Change the title, author, subject and keywords your PDF reports about itself, or take all of it off the document at once.',
  'tool.edit-metadata.action': 'Save metadata',

  'tool.edit-metadata.steps.heading': 'How to change what a PDF says about itself',
  'tool.edit-metadata.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.edit-metadata.steps.2':
    'The boxes fill with what the document says now. Change what you want, or choose to remove all of it.',
  'tool.edit-metadata.steps.3': 'Press save metadata, then download the document.',

  'tool.edit-metadata.about.heading': 'About PDF metadata',
  'tool.edit-metadata.about.body':
    'Every PDF carries a few facts about itself that are not printed on any page: a title, an author, a subject, some keywords, the software that produced it and the dates it was made and last changed. Readers use the title for the window caption and for search results, which is why so many documents are called something like a file name with a version number on the end. The rest is mostly written by whatever produced the file, without being asked and without being shown, and it travels with the document wherever you send it. That is worth knowing before you send one anywhere: a document can name you, your employer, the program you used and the day you really wrote it, long after you have changed every word on the page. This changes the four fields that are yours to change, and the remove-all action takes the lot off, including the second hidden copy that modern software writes alongside the first.',

  'tool.edit-metadata.privacy.heading': 'Your file never leaves your device',
  'tool.edit-metadata.privacy.body':
    'The work runs inside your browser and uses your own device to do it. Your document is not uploaded, not stored, and not sent to us, so there is no copy anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and edit a file anyway. It still works.',

  'tool.edit-metadata.faq.heading': 'Questions',
  'tool.edit-metadata.faq.1.question': 'Does removing it all really remove everything?',
  'tool.edit-metadata.faq.1.answer':
    'It removes the title, author, subject, keywords, the producing software and both dates, and it removes the second copy that modern producers write as an XMP packet, which is the part most tools leave behind. What it cannot touch is anything written into the page itself: a name typed in a letter, or signed on a signature line, is content and stays.',
  'tool.edit-metadata.faq.2.question': 'Why is the author somebody I have never heard of?',
  'tool.edit-metadata.faq.2.answer':
    'Because the document was probably made from a template, or by software signed in as whoever installed it, and the field was filled in once and then copied forward. It is worth checking before you send a document on, which is the main reason this tool exists.',
  'tool.edit-metadata.faq.3.question': 'Can I change the creation date?',
  'tool.edit-metadata.faq.3.answer':
    'No, and that is deliberate. A date somebody can set to anything is not a date any more, and it is the one thing on a document people expect to be automatic. You can remove both dates with the remove-all action, which is honest in a way that rewriting them would not be.',

  // --- Fill PDF form (FR-119) --------------------------------------------------------------
  //
  // The person here has a form and no software to fill it in with, or a reader that will not
  // save what they typed. The copy's one job beyond the obvious is the XFA answer: a form that
  // opens as "please wait" or "this document requires Adobe Reader" is a different kind of form,
  // and saying so plainly is more useful than the empty page another tool would hand back.

  'tool.fill-pdf-form.title': 'Fill in a PDF form in your browser | MisterPDF',
  'tool.fill-pdf-form.meta-description':
    'Type into the fields of a PDF form, tick its boxes and choose its options, then download the filled form. Your file never leaves your device.',

  'tool.fill-pdf-form.heading': 'Fill PDF form',
  'tool.fill-pdf-form.summary':
    'Fill in the fields of a PDF form without printing it or installing anything, and keep a copy that every reader shows the same way.',
  'tool.fill-pdf-form.action': 'Save filled form',

  'tool.fill-pdf-form.steps.heading': 'How to fill in a PDF form',
  'tool.fill-pdf-form.steps.1':
    'Add your PDF form. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.fill-pdf-form.steps.2':
    'Each field in the form appears here, already holding whatever it held. Fill in the ones marked required.',
  'tool.fill-pdf-form.steps.3': 'Press save filled form, then download the document.',

  'tool.fill-pdf-form.about.heading': 'About filling in PDF forms',
  'tool.fill-pdf-form.about.body':
    'A PDF form is an ordinary document with boxes laid over it, and each box knows what kind of answer it takes: some words, a tick, one choice from a list, or several. This finds every box in the document and gives you an input for each, in the order the form lists them, with the ones the author marked as required labelled so. Boxes the author locked are shown and cannot be changed. What you enter is written back into the boxes themselves, so the result is still a form: anyone can open it, see your answers, and change them. If you want the answers to become part of the page instead, so that nobody can edit them and every printer shows them, flatten the filled form afterwards. Some forms are built with an older technology called XFA, which only certain readers understand. Those cannot be filled here, and you will be told so rather than handed back an empty form.',

  'tool.fill-pdf-form.privacy.heading': 'Your file never leaves your device',
  'tool.fill-pdf-form.privacy.body':
    'The work runs inside your browser and uses your own device to do it. Your form and your answers are not uploaded, not stored, and not sent to us, so there is no copy anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and fill a form anyway. It still works.',

  'tool.fill-pdf-form.faq.heading': 'Questions',
  'tool.fill-pdf-form.faq.1.question': 'Why does it say my form cannot be filled?',
  'tool.fill-pdf-form.faq.1.answer':
    'Either the document has no fillable boxes at all, which is common for forms that were scanned or saved from a printout, or it is an XFA form, which is a different kind of form that only a few readers understand. A form that opens with a message asking you to wait or to use a particular reader is usually XFA. For a scanned form, add text where the answers go instead.',
  'tool.fill-pdf-form.faq.2.question': 'Can I write in Urdu or another script?',
  'tool.fill-pdf-form.faq.2.answer':
    'Not yet. The answers are drawn in a standard font that every reader has, and that font covers the Latin alphabet only. Rather than write something that would show up as empty boxes, the tool tells you which answer it cannot draw so you can change it.',
  'tool.fill-pdf-form.faq.3.question': 'Is a password field kept secret?',
  'tool.fill-pdf-form.faq.3.answer':
    'No. A password field hides what is typed while you are typing it, but the answer is stored in the document as ordinary text that anyone with the file can read. If what you are entering needs protecting, protect the whole document with a password after filling it in.',

  // --- Sign PDF (FR-118) -------------------------------------------------------------------
  //
  // Most people arriving here have been sent a document with "please sign and return" and have no
  // printer. The copy serves them plainly, and carries the one distinction they may not know to
  // ask about: this is a picture of a signature, which is what "sign and return" nearly always
  // means, and not a digital signature, which is what a few contexts require.

  'tool.sign-pdf.title': 'Sign a PDF in your browser | MisterPDF',
  'tool.sign-pdf.meta-description':
    'Draw, type or upload your signature and place it on any page of a PDF, or in its signature box. Your file never leaves your device.',

  'tool.sign-pdf.heading': 'Sign PDF',
  'tool.sign-pdf.summary':
    'Put your signature on a PDF without printing it: draw it, type it, or use a picture of it, and place it where it belongs.',
  'tool.sign-pdf.action': 'Sign PDF',

  'tool.sign-pdf.steps.heading': 'How to sign a PDF',
  'tool.sign-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.sign-pdf.steps.2':
    'Draw your signature, type it, or add a picture of it. Then choose the page and move it into place, or pick the signature box the document already has.',
  'tool.sign-pdf.steps.3': 'Press sign PDF, then download the signed document.',

  'tool.sign-pdf.about.heading': 'About signing a PDF',
  'tool.sign-pdf.about.body':
    'When somebody asks you to sign a document and send it back, what they nearly always want is your signature on the page, where a pen would have put it. This does exactly that without a printer or a scanner. Draw it with a finger or a mouse, type your name and have it set in a handwriting-style face, or use a photo or scan of your real signature. Then choose the page and drag it into place, or, if the document has a box set aside for a signature, put it straight into that box. The signature becomes part of the page, so it prints and shows the same in every reader. What this is not is a digital signature. A digital signature is a cryptographic seal tied to a certificate, which proves who signed and that nothing has changed since; a picture of a signature proves neither. Most forms, letters and agreements only ask for the picture, but if you have been asked for a certificate-based signature, this is not it.',

  'tool.sign-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.sign-pdf.privacy.body':
    'The work runs inside your browser and uses your own device to do it. Your document and your signature are not uploaded, not stored, and not sent to us, so there is no copy of either anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and sign a file anyway. It still works.',

  'tool.sign-pdf.faq.heading': 'Questions',
  'tool.sign-pdf.faq.1.question': 'Is this legally binding?',
  'tool.sign-pdf.faq.1.answer':
    'A signature placed on a document is accepted for a great many everyday purposes, in the same way a signed and scanned page is. Whether it is enough for a particular agreement depends on the agreement and on where you are, so if it matters, ask whoever sent you the document. If they have asked for a digital or certificate-based signature, this is not that.',
  'tool.sign-pdf.faq.2.question': 'Can I sign more than one page?',
  'tool.sign-pdf.faq.2.answer':
    'One signature, in one place, each time. To initial several pages, sign the signed document again and choose the next page. The original is never changed, so you can start over at any point.',
  'tool.sign-pdf.faq.3.question': 'Why is my signature not where I put it in the form?',
  'tool.sign-pdf.faq.3.answer':
    'Some forms draw their own box over the page, and a box with a solid background can hide what is underneath it. Place the signature yourself just beside the box instead, or flatten the form first and then sign it.',

  // --- The overlay positioner (FR-107 to FR-110) ------------------------------------------
  //
  // Shared, because none of it names the operation. "Move right" is the same instruction
  // whether what moves is a watermark, a page number or a crop window, and the heading that
  // does name the operation arrives as a prop like the page grid's.

  // --- Compress PDF (FR-115) -------------------------------------------------------------
  //
  // Honest about the method, because it decides who this helps: the saving comes from the
  // pictures in a document, so a scanned contract shrinks a lot and a text-only report hardly
  // at all. Saying so up front is better than a visitor finding out from a 2% result.

  'tool.compress-pdf.title': 'Compress a PDF in your browser | MisterPDF',
  'tool.compress-pdf.meta-description':
    'Make a PDF smaller by shrinking the photos and scans inside it, at the quality you choose. Your file never leaves your device.',

  'tool.compress-pdf.heading': 'Compress PDF',
  'tool.compress-pdf.summary':
    'Make a PDF smaller so it fits through an email or an upload form, and see exactly how much smaller it got.',
  'tool.compress-pdf.action': 'Compress PDF',

  'tool.compress-pdf.steps.heading': 'How to compress a PDF',
  'tool.compress-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.compress-pdf.steps.2':
    'Choose how much to compress it. The recommended setting suits email and most upload forms.',
  'tool.compress-pdf.steps.3':
    'Press compress PDF, check the new size, and download the smaller document.',

  'tool.compress-pdf.about.heading': 'About compressing a PDF',
  'tool.compress-pdf.about.body':
    'Most large PDFs are large because of the pictures in them: scanned pages, photos taken on a phone, images pasted in at far more detail than a screen or a printer can use. This makes those pictures smaller. Each one is reduced to the detail the setting you choose allows and saved again in a more compact form, and the rest of the file is tidied without changing anything you can see. Light keeps pictures sharp enough to print. Recommended suits email, the web and most upload forms. Strong makes the smallest file and is best for reading on a screen, where softer pictures do not matter. Text, fonts and drawings are left exactly as they are, so a document that is mostly text may only get a little smaller. If the result would not be smaller at all, you get your original file back, unchanged, and are told so.',

  'tool.compress-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.compress-pdf.privacy.body':
    'The work runs inside your browser and uses your own device to do it. Your document is not uploaded, not stored, and not sent to us, so there is no copy of it anywhere for us to delete afterwards. You can check this for yourself: once the page has loaded, turn off your internet connection and compress a file anyway. It still works.',

  'tool.compress-pdf.faq.heading': 'Questions',
  'tool.compress-pdf.faq.1.question': 'Will compressing my PDF make it look worse?',
  'tool.compress-pdf.faq.1.answer':
    'Only the pictures in it can change, and only as much as the setting you pick allows. Text, fonts and line drawings are not touched, so they stay as sharp as they were. Light is hard to tell apart from the original even on paper; Strong is noticeably softer if you zoom in on a photo.',
  'tool.compress-pdf.faq.2.question': 'Why did my PDF hardly get smaller?',
  'tool.compress-pdf.faq.2.answer':
    'Because there was little in it to shrink. A document that is mostly text is usually small already, and what size it has comes from its fonts, which this does not change. Documents with scans or photos in them are where the large savings are.',
  'tool.compress-pdf.faq.3.question': 'Is my original file changed?',
  'tool.compress-pdf.faq.3.answer':
    'No. You download a new, smaller copy and the original stays exactly as it was, so you can try a different setting or keep using the original if you prefer.',

  // --- Redact PDF (FR-122) ---------------------------------------------------------------
  //
  // The copy has one job beyond the usual: to say plainly what makes this different from
  // drawing a black box, because the people arriving here have usually been told to "black out"
  // a document and many of the tools they will find next do exactly the unsafe thing. It also
  // states the trade the safe method costs — redacted pages become pictures — and what the tool
  // does not touch, because a redaction that leaves the name in the document title is still a
  // leak, and the user is the only one who can check that.

  'tool.redact-pdf.title': 'Redact a PDF in your browser | MisterPDF',
  'tool.redact-pdf.meta-description':
    'Black out names, numbers and anything else in a PDF and remove it for good, not just cover it up. Your file never leaves your device.',

  'tool.redact-pdf.heading': 'Redact PDF',
  'tool.redact-pdf.summary':
    'Remove text and pictures from parts of a PDF for good. What you black out is deleted from the file, not hidden under a box.',
  'tool.redact-pdf.action': 'Redact PDF',

  'tool.redact-pdf.steps.heading': 'How to redact a PDF',
  'tool.redact-pdf.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.redact-pdf.steps.2':
    'Choose a page and drag across everything on it you want removed. Mark as many areas as you need, on as many pages as you need.',
  'tool.redact-pdf.steps.3':
    'Press redact PDF, download the redacted document, and look through it before you send it.',

  'tool.redact-pdf.about.heading': 'About redacting a PDF',
  'tool.redact-pdf.about.body':
    'A lot of documents that have been "blacked out" have not been. Drawing a black box over a name or an account number hides it on the screen, but the text is still in the file underneath, and anybody can copy it out or find it with a search. This tool does not do that. Every page you mark is rebuilt as a picture of itself with the areas you chose painted solid black, and the page\'s original text, images and drawing are deleted from the file. There is nothing under the black, because nothing is left underneath. The cost is that the text on a redacted page can no longer be selected or searched; pages you do not mark are left exactly as they were. Comments, form fields and links on a redacted page are removed along with its content. What this does not change is the document\'s title, author and other properties, its bookmarks, and any files attached to it, so if any of those could mention what you are removing, check them before you send it.',

  'tool.redact-pdf.privacy.heading': 'Your file never leaves your device',
  'tool.redact-pdf.privacy.body':
    'The work runs inside your browser and uses your own device to do it. The document you are redacting is not uploaded, not stored, and not sent to us, which matters more here than anywhere: the whole point is that nobody else sees what you are removing. You can check this for yourself: once the page has loaded, turn off your internet connection and redact a file anyway. It still works.',

  'tool.redact-pdf.faq.heading': 'Questions',
  'tool.redact-pdf.faq.1.question': 'Can the redacted text be recovered?',
  'tool.redact-pdf.faq.1.answer':
    'Not from the file this produces. The pages you redact are rebuilt as pictures with the marked areas painted black, and the original text, images and drawing on those pages are deleted rather than covered. Nothing under the black can be copied, searched or extracted, because nothing is there. Keep in mind that the original file you started from is unchanged, so do not send that one by mistake.',
  'tool.redact-pdf.faq.2.question': 'Why can I no longer select the text on pages I redacted?',
  'tool.redact-pdf.faq.2.answer':
    'Because that text is what had to go. Removing words from a page while keeping the rest of it selectable means editing the page in ways that can quietly miss something, and a redaction that misses something is worse than none. So every page with a redaction is replaced by a picture of itself. Pages without a redaction keep their text exactly as it was.',
  'tool.redact-pdf.faq.3.question': 'Is there anything this does not remove?',
  'tool.redact-pdf.faq.3.answer':
    'It removes everything inside the areas you mark, and the comments, form fields and links on those pages. It does not change the document\'s title, author or other properties, its bookmarks, or files attached to it, any of which could mention what you redacted. Edit metadata will show you the properties and can remove them all.',

  // --- PDF to text (FR-123) ----------------------------------------------------------------
  //
  // The people who arrive here want the words out of a document to paste somewhere else. What
  // they need told is the one case it cannot help with: a scan has no words in it, only a
  // picture of them.

  'tool.pdf-to-text.title': 'Convert PDF to text in your browser | MisterPDF',
  'tool.pdf-to-text.meta-description':
    'Copy all the text out of a PDF into a plain text file you can open, search and paste anywhere. Your file never leaves your device.',
  'tool.pdf-to-text.heading': 'PDF to text',
  'tool.pdf-to-text.summary':
    'Take every word out of a PDF and save it as a plain text file, laid out line by line as it was on the page.',
  'tool.pdf-to-text.action': 'Extract text',
  'tool.pdf-to-text.steps.heading': 'How to convert a PDF to text',
  'tool.pdf-to-text.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.pdf-to-text.steps.2':
    'Press extract text. Every page is read, in order, from the first to the last.',
  'tool.pdf-to-text.steps.3':
    'Download the text file and open it in any editor, or paste it wherever you need it.',
  'tool.pdf-to-text.about.heading': 'About converting a PDF to text',
  'tool.pdf-to-text.about.body':
    'Most PDFs made on a computer carry their words as text, which is why you can select and search them. This reads that text from every page and writes it into a plain text file: no fonts, no pictures, no layout, just the words, so they can go into an email, a spreadsheet, a translation tool or a program of your own. Each line on the page becomes a line in the file, so addresses, lists and short rows keep their shape, and a blank line separates one paragraph or page from the next. Text in other scripts, including Urdu and Arabic, comes out in reading order. The file is saved as UTF-8, which every current editor opens correctly. Pictures are not text, so a scanned page or a photo saved as a PDF has nothing to read; if that is the whole document, you are told so rather than given an empty file.',
  'tool.pdf-to-text.privacy.heading': 'Your file never leaves your device',
  'tool.pdf-to-text.privacy.body':
    'The text is read inside your browser, using your own device. Your document is not uploaded, not stored, and not sent to us, and neither is the text taken from it, so there is no copy of either anywhere for us to delete. You can check this for yourself: once the page has loaded, turn off your internet connection and extract the text anyway. It still works.',
  'tool.pdf-to-text.faq.heading': 'Questions',
  'tool.pdf-to-text.faq.1.question': 'Why does it say my PDF has no text?',
  'tool.pdf-to-text.faq.1.answer':
    'Because its pages are pictures of text rather than text, which is what a scanner or a phone camera makes. You can usually tell by trying to select a word in a PDF viewer: if you cannot, there is no text to extract. Text has to be recognised from the picture first, which is a different job called OCR.',
  'tool.pdf-to-text.faq.2.question': 'Will the layout be kept?',
  'tool.pdf-to-text.faq.2.answer':
    'Line breaks and paragraph breaks are kept, but nothing else: a text file has no columns, fonts, tables or pictures. Columns are read one after the other, in the order the document was written. If you need the formatting, a Word document is the better choice.',
  'tool.pdf-to-text.faq.3.question': 'Why are some words in the wrong order?',
  'tool.pdf-to-text.faq.3.answer':
    'A PDF stores where each piece of text goes on the page, not the order to read it in. Text comes out in the order the program that made the PDF wrote it, which is almost always the reading order, but a heavily designed page, such as a magazine spread or a form, can come out jumbled.',

  // --- PDF to Markdown (FR-124) ------------------------------------------------------------
  //
  // Honest that the structure is a reading of how the page looks, because it is: a PDF does not
  // record which line is a heading, and the people who use Markdown will check.

  'tool.pdf-to-markdown.title': 'Convert PDF to Markdown in your browser | MisterPDF',
  'tool.pdf-to-markdown.meta-description':
    'Turn a PDF into Markdown with its headings, lists and paragraphs worked out from the page. Your file never leaves your device.',
  'tool.pdf-to-markdown.heading': 'PDF to Markdown',
  'tool.pdf-to-markdown.summary':
    'Turn a PDF into a Markdown file, with headings, lists, paragraphs and code worked out from how the page looks.',
  'tool.pdf-to-markdown.action': 'Convert to Markdown',
  'tool.pdf-to-markdown.steps.heading': 'How to convert a PDF to Markdown',
  'tool.pdf-to-markdown.steps.1':
    'Add your PDF. Drag it onto the page, choose it from your device, or paste it from the clipboard.',
  'tool.pdf-to-markdown.steps.2':
    'Press convert to Markdown. Every page is read, and its headings, lists and paragraphs are worked out.',
  'tool.pdf-to-markdown.steps.3':
    'Download the Markdown file and open it in your editor, notes app or documentation site.',
  'tool.pdf-to-markdown.about.heading': 'About converting a PDF to Markdown',
  'tool.pdf-to-markdown.about.body':
    'Markdown is plain text with a few marks that give it structure: a # before a heading, a dash before a list item. It is what most notes apps, wikis, documentation sites and code repositories use. A PDF does not record which line is a heading, so this works it out the way a reader does. Text set clearly larger than the body of the document, on a short line of its own, becomes a heading, and the largest sizes become the highest levels. A short bold line on its own becomes a heading too. Lines that start with a bullet or a number become a list, and a line that wraps stays part of its item. Text in a typewriter-style font becomes a code block with its indentation kept. Everything else becomes paragraphs, with words broken across a line joined back together. Characters that mean something in Markdown, such as * and _, are escaped so your text stays text. Pictures are not text, so a scanned PDF has nothing to convert, and you are told so.',
  'tool.pdf-to-markdown.privacy.heading': 'Your file never leaves your device',
  'tool.pdf-to-markdown.privacy.body':
    'The conversion runs inside your browser, using your own device. Your document is not uploaded, not stored, and not sent to us, and neither is the text taken from it, so there is no copy of either anywhere for us to delete. You can check this for yourself: once the page has loaded, turn off your internet connection and convert a file anyway. It still works.',
  'tool.pdf-to-markdown.faq.heading': 'Questions',
  'tool.pdf-to-markdown.faq.1.question': 'Why is a heading in my PDF plain text in the Markdown?',
  'tool.pdf-to-markdown.faq.1.answer':
    'Because it looked like the text around it. Headings are recognised by being larger than the body text, or bold and on a line of their own. A heading set at the same size and weight as the paragraphs has nothing to tell it apart, so it stays a paragraph. You can add the # yourself in a moment.',
  'tool.pdf-to-markdown.faq.2.question': 'Are tables and pictures converted?',
  'tool.pdf-to-markdown.faq.2.answer':
    'No. The text inside a table comes out, row by row, but not as a Markdown table, because a PDF does not record where one cell ends and the next begins. Pictures are left out, since a Markdown file can only point to a picture stored somewhere else.',
  'tool.pdf-to-markdown.faq.3.question': 'Why does it say my PDF has no text?',
  'tool.pdf-to-markdown.faq.3.answer':
    'Because its pages are pictures of text, which is what a scanner or a phone camera makes. If you cannot select a word in a PDF viewer, there is no text to convert. Text has to be recognised from the picture first, which is a different job called OCR.',

  // --- Compare PDF (FR-125) ----------------------------------------------------------------
  //
  // What is compared is the words. People come here to find what someone changed in a contract
  // or a draft, and they need to know up front that moved or restyled text is not reported and
  // that a scan cannot be compared.

  'tool.compare-pdf.title': 'Compare two PDFs and see what changed | MisterPDF',
  'tool.compare-pdf.meta-description':
    'Put two versions of a PDF side by side and see every word that was removed or added. Your files never leave your device.',
  'tool.compare-pdf.heading': 'Compare PDF',
  'tool.compare-pdf.summary':
    'Put two versions of a document side by side and see exactly which words were taken out and which were put in.',
  'tool.compare-pdf.action': 'Compare PDFs',
  'tool.compare-pdf.steps.heading': 'How to compare two PDFs',
  'tool.compare-pdf.steps.1':
    'Add the two PDFs. Drag them onto the page, choose them from your device, or paste them from the clipboard.',
  'tool.compare-pdf.steps.2':
    'Check which is the earlier version and which the later one, and swap them if they are the wrong way round.',
  'tool.compare-pdf.steps.3':
    'Press compare PDFs, read the differences on the page, and download the comparison to keep or share.',
  'tool.compare-pdf.about.heading': 'About comparing PDFs',
  'tool.compare-pdf.about.body':
    'When a contract, a policy or a draft comes back from someone else, the question is what they changed. This reads the text of both documents and lines them up, line by line, in two columns: the earlier version on the left and the later one on the right. Words that were taken out are struck through and highlighted on the left, and words that were put in are underlined and highlighted on the right, so a single changed word in a long paragraph is easy to spot. Lines that only exist in one version are shown on that side alone. At the top you see how many words were removed and added, or that the two documents say the same thing. Only the words are compared. Text that moved to another page, was re-wrapped, or changed font or colour is not reported as a change, and pictures are not compared. The comparison can be downloaded as a web page that opens in any browser, even offline, and can be printed or sent on.',
  'tool.compare-pdf.privacy.heading': 'Your files never leave your device',
  'tool.compare-pdf.privacy.body':
    'Both documents are read and compared inside your browser, using your own device. Neither is uploaded, stored, or sent to us, and neither is the text taken from them, so there is no copy of either anywhere for us to delete. You can check this for yourself: once the page has loaded, turn off your internet connection and compare two files anyway. It still works.',
  'tool.compare-pdf.faq.heading': 'Questions',
  'tool.compare-pdf.faq.1.question': 'Does it show changes to formatting or pictures?',
  'tool.compare-pdf.faq.1.answer':
    'No, only to the words. Bold text made italic, a paragraph moved to the next page, or a picture swapped for another are not reported. That keeps the comparison to what was actually said, which is usually what matters in a contract or a draft.',
  'tool.compare-pdf.faq.2.question': 'Why does it say one of my PDFs has no text?',
  'tool.compare-pdf.faq.2.answer':
    'Because that document\'s pages are pictures of text, as a scan or a photo is. A picture has no words to compare, and comparing it would report the whole of the other document as new. If you cannot select a word in a PDF viewer, there is no text to compare.',
  'tool.compare-pdf.faq.3.question': 'Which file should go first?',
  'tool.compare-pdf.faq.3.answer':
    'The earlier version. Words that are in the first file and not the second are shown as removed, and words in the second and not the first as added. If you add them the wrong way round, swap them before comparing.',

  // --- Scan to PDF (FR-126) ----------------------------------------------------------------
  //
  // Most people arriving here are on a phone with a paper in front of them. The copy says how to
  // get a good picture, and that the camera is optional: photos already taken work too.

  'tool.scan-to-pdf.title': 'Scan documents to PDF with your phone camera | MisterPDF',
  'tool.scan-to-pdf.meta-description':
    'Photograph paper pages with your camera, straighten them automatically, and save them as one PDF. Your pictures never leave your device.',
  'tool.scan-to-pdf.heading': 'Scan to PDF',
  'tool.scan-to-pdf.summary':
    'Photograph paper pages with your phone or webcam, have each one cut out and straightened, and save them all as one PDF.',
  'tool.scan-to-pdf.action': 'Make PDF',
  'tool.scan-to-pdf.steps.heading': 'How to scan a document to PDF',
  'tool.scan-to-pdf.steps.1':
    'Press use the camera and take a picture of each page, or add photos you have already taken.',
  'tool.scan-to-pdf.steps.2':
    'Check the pages. Retake any that are blurred, and move them into the right order.',
  'tool.scan-to-pdf.steps.3':
    'Press make PDF and download the document, one page for each picture.',
  'tool.scan-to-pdf.about.heading': 'About scanning to PDF',
  'tool.scan-to-pdf.about.body':
    'You do not need a scanner to turn paper into a PDF. Lay the page on a table, ideally one darker than the paper, and take a picture with all four corners in view. Each picture is then searched for the edges of the page, the page is cut out from the table around it, and it is straightened, so a sheet photographed at an angle comes out square, as if it had been scanned flat. If the edges cannot be found, for example when a white page is lying on a white desk, the picture is kept whole rather than cut wrongly, and you can retake it or turn straightening off. You can retake any page, remove it, or move it up or down before the PDF is made. Each page is placed on an A4 or Letter sheet, turned to match the picture, or on a page the same shape as the picture. If the camera cannot be used, because there is none or you have not allowed it, you can add photos of your pages instead and the result is the same. The pages are pictures, so their text cannot be selected or searched until it has been recognised with OCR.',
  'tool.scan-to-pdf.privacy.heading': 'Your pictures never leave your device',
  'tool.scan-to-pdf.privacy.body':
    'The camera picture goes straight from your camera into this page, and the straightening and the PDF are made inside your browser, using your own device. Nothing is uploaded, stored, or sent to us, so there is no copy of your pages anywhere for us to delete. You can check this for yourself: once the page has loaded, turn off your internet connection and scan a page anyway. It still works.',
  'tool.scan-to-pdf.faq.heading': 'Questions',
  'tool.scan-to-pdf.faq.1.question': 'Why was my page not straightened?',
  'tool.scan-to-pdf.faq.1.answer':
    'Because its edges could not be told apart from what it was lying on. This works best with the paper on a darker surface and all four corners in the picture. A white page on a white desk, or a picture where the page fills the whole frame, is kept as it is. Retake it on a darker surface if you want it cut out.',
  'tool.scan-to-pdf.faq.2.question': 'Why does it ask to use my camera?',
  'tool.scan-to-pdf.faq.2.answer':
    'Because your browser asks before any page uses the camera. The picture is only used here, on your device. If you would rather not allow it, say no and add photos from your gallery instead; everything else works the same.',
  'tool.scan-to-pdf.faq.3.question': 'Can I search the text in the PDF?',
  'tool.scan-to-pdf.faq.3.answer':
    'Not yet. Each page is a picture of the paper, so the words are not text a computer can read. Text recognition, called OCR, turns a picture of words into searchable text, and is a separate step.',

  // --- The server tier: Office documents to PDF (FR-200, FR-202, FR-204, FR-206) ---------
  //
  // The privacy section says the opposite of every other route's, because it has to (FR-200):
  // the file is uploaded. What it can promise is what the server enforces — an isolated
  // conversion with no network (FR-227), deletion on download (FR-225), and a sweep for the
  // files nobody collected (FR-226). No retention figure in the words, for the reason the
  // upload notice gives: the period is runtime-configurable (DC-09). `{uploadLimit}` is read
  // from configuration by the route, so the answer changes when the limit does.

  'tool.word-to-pdf.title': 'Convert Word to PDF online, free | MisterPDF',
  'tool.word-to-pdf.meta-description':
    'Turn a Word document into a PDF. Works with DOCX, DOC, ODT, RTF and plain text. Free, with no sign-up, and your file is deleted once you download the PDF.',
  'tool.word-to-pdf.heading': 'Word to PDF',
  'tool.word-to-pdf.summary':
    'Turn a Word document into a PDF that looks the same on every device.',
  'tool.word-to-pdf.action': 'Convert to PDF',
  'tool.word-to-pdf.steps.heading': 'How to convert Word to PDF',
  'tool.word-to-pdf.steps.1': 'Choose your Word document, or drag it onto the page.',
  'tool.word-to-pdf.steps.2':
    'Press Convert to PDF. Your file is uploaded and converted on our server.',
  'tool.word-to-pdf.steps.3': 'Download your PDF. The copy on our server is deleted as you do.',
  'tool.word-to-pdf.about.heading': 'About converting Word to PDF',
  'tool.word-to-pdf.about.body':
    'A PDF keeps your layout, fonts and page breaks fixed, so the document reads the same wherever it is opened. The title, author, subject and keywords you gave the document are kept. Nothing is added to say which software made the PDF.',
  'tool.word-to-pdf.privacy.heading': 'What happens to your file',
  'tool.word-to-pdf.privacy.body':
    'Word documents cannot be converted inside a browser, so this tool uploads your file. It is converted in a sealed space with no internet access, and deleted as soon as you download the PDF. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.word-to-pdf.faq.heading': 'Questions',
  'tool.word-to-pdf.faq.1.question': 'How large a document can I convert?',
  'tool.word-to-pdf.faq.1.answer':
    'Up to {uploadLimit}. For a larger file, save a copy with smaller pictures and try that.',
  'tool.word-to-pdf.faq.2.question': 'Why does my PDF look slightly different from Word?',
  'tool.word-to-pdf.faq.2.answer':
    'Usually a font. If the document uses a font our server does not have, a similar one is used instead. Embedding the fonts when you save in Word avoids this.',
  'tool.word-to-pdf.faq.3.question': 'Can I convert a document with a password?',
  'tool.word-to-pdf.faq.3.answer':
    'Not yet. Remove the password in Word, convert the document, and protect the PDF afterwards if you need to.',

  'tool.excel-to-pdf.title': 'Convert Excel to PDF online, free | MisterPDF',
  'tool.excel-to-pdf.meta-description':
    'Turn a spreadsheet into a PDF. Works with XLSX, XLS, ODS and CSV. Free, with no sign-up, and your file is deleted once you download the PDF.',
  'tool.excel-to-pdf.heading': 'Excel to PDF',
  'tool.excel-to-pdf.summary': 'Turn a spreadsheet into a PDF that is easy to share and print.',
  'tool.excel-to-pdf.action': 'Convert to PDF',
  'tool.excel-to-pdf.steps.heading': 'How to convert Excel to PDF',
  'tool.excel-to-pdf.steps.1': 'Choose your spreadsheet, or drag it onto the page.',
  'tool.excel-to-pdf.steps.2':
    'Press Convert to PDF. Your file is uploaded and converted on our server.',
  'tool.excel-to-pdf.steps.3': 'Download your PDF. The copy on our server is deleted as you do.',
  'tool.excel-to-pdf.about.heading': 'About converting Excel to PDF',
  'tool.excel-to-pdf.about.body':
    'Each sheet is laid out on pages using the print settings saved in the spreadsheet, such as page size, orientation and print area. A CSV file has no print settings, so it is laid out on standard pages.',
  'tool.excel-to-pdf.privacy.heading': 'What happens to your file',
  'tool.excel-to-pdf.privacy.body':
    'Spreadsheets cannot be converted inside a browser, so this tool uploads your file. It is converted in a sealed space with no internet access, and deleted as soon as you download the PDF. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.excel-to-pdf.faq.heading': 'Questions',
  'tool.excel-to-pdf.faq.1.question': 'How large a spreadsheet can I convert?',
  'tool.excel-to-pdf.faq.1.answer':
    'Up to {uploadLimit}. For a larger file, delete the sheets you do not need and try again.',
  'tool.excel-to-pdf.faq.2.question': 'Why is my sheet split across several pages?',
  'tool.excel-to-pdf.faq.2.answer':
    'The sheet is wider or longer than one page. Set a print area, or choose to fit the sheet on one page in your spreadsheet\'s print settings, then convert again.',
  'tool.excel-to-pdf.faq.3.question': 'Are formulas kept?',
  'tool.excel-to-pdf.faq.3.answer':
    'The PDF shows the values your formulas had when the file was last saved. A PDF cannot recalculate them.',

  'tool.powerpoint-to-pdf.title': 'Convert PowerPoint to PDF online, free | MisterPDF',
  'tool.powerpoint-to-pdf.meta-description':
    'Turn a presentation into a PDF, one slide per page. Works with PPTX, PPT and ODP. Free, with no sign-up, and your file is deleted once you download the PDF.',
  'tool.powerpoint-to-pdf.heading': 'PowerPoint to PDF',
  'tool.powerpoint-to-pdf.summary':
    'Turn a presentation into a PDF with one slide on each page.',
  'tool.powerpoint-to-pdf.action': 'Convert to PDF',
  'tool.powerpoint-to-pdf.steps.heading': 'How to convert PowerPoint to PDF',
  'tool.powerpoint-to-pdf.steps.1': 'Choose your presentation, or drag it onto the page.',
  'tool.powerpoint-to-pdf.steps.2':
    'Press Convert to PDF. Your file is uploaded and converted on our server.',
  'tool.powerpoint-to-pdf.steps.3':
    'Download your PDF. The copy on our server is deleted as you do.',
  'tool.powerpoint-to-pdf.about.heading': 'About converting PowerPoint to PDF',
  'tool.powerpoint-to-pdf.about.body':
    'Each slide becomes one page, in order, at the slide\'s own shape. A PDF is easy to send, opens on any device, and cannot be changed by accident while it is being read.',
  'tool.powerpoint-to-pdf.privacy.heading': 'What happens to your file',
  'tool.powerpoint-to-pdf.privacy.body':
    'Presentations cannot be converted inside a browser, so this tool uploads your file. It is converted in a sealed space with no internet access, and deleted as soon as you download the PDF. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.powerpoint-to-pdf.faq.heading': 'Questions',
  'tool.powerpoint-to-pdf.faq.1.question': 'How large a presentation can I convert?',
  'tool.powerpoint-to-pdf.faq.1.answer':
    'Up to {uploadLimit}. For a larger file, compress the pictures in PowerPoint and try again.',
  'tool.powerpoint-to-pdf.faq.2.question': 'Are animations and videos kept?',
  'tool.powerpoint-to-pdf.faq.2.answer':
    'No. A PDF page is still, so each slide appears as it looks once every animation has finished. Videos show their first frame.',
  'tool.powerpoint-to-pdf.faq.3.question': 'Are my speaker notes included?',
  'tool.powerpoint-to-pdf.faq.3.answer':
    'No. The PDF shows the slides only, so your notes stay private.',

  'tool.ocr-pdf.title': 'OCR PDF: make a scanned PDF searchable, free | MisterPDF',
  'tool.ocr-pdf.meta-description':
    'Make a scanned PDF searchable: recognise its text so you can search, select and copy it. Reads English and Urdu. Free, no sign-up, and your file is deleted after.',
  'tool.ocr-pdf.heading': 'OCR PDF',
  'tool.ocr-pdf.summary':
    'Turn a scanned PDF into one whose words you can search, select and copy.',
  'tool.ocr-pdf.action': 'Recognise text',
  'tool.ocr-pdf.steps.heading': 'How to make a scanned PDF searchable',
  'tool.ocr-pdf.steps.1': 'Choose your scanned PDF, or drag it onto the page.',
  'tool.ocr-pdf.steps.2':
    'Press Recognise text. Your file is uploaded and read on our server.',
  'tool.ocr-pdf.steps.3': 'Download your PDF. The copy on our server is deleted as you do.',
  'tool.ocr-pdf.about.heading': 'About recognising text in a scan',
  'tool.ocr-pdf.about.body':
    'A scanned page is a picture of words, so it cannot be searched or copied from. This tool reads the words in each scanned page and lays them, invisibly, exactly over the picture. The pages look the same as before, and pages that already had text are left alone. English and Urdu are both read, even on the same page.',
  'tool.ocr-pdf.privacy.heading': 'What happens to your file',
  'tool.ocr-pdf.privacy.body':
    'Text recognition cannot run inside a browser at a size most phones can load, so this tool uploads your file. It is read in a sealed space with no internet access, and deleted as soon as you download the result. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.ocr-pdf.faq.heading': 'Questions',
  'tool.ocr-pdf.faq.1.question': 'How large a scan can I upload?',
  'tool.ocr-pdf.faq.1.answer':
    'Up to {uploadLimit}. For a larger scan, split it into parts first and recognise each one.',
  'tool.ocr-pdf.faq.2.question': 'Why are some words recognised wrongly?',
  'tool.ocr-pdf.faq.2.answer':
    'Recognition depends on the scan. A page scanned straight, at 300 dots per inch or more, with even lighting, reads best. Handwriting is not recognised.',
  'tool.ocr-pdf.faq.3.question': 'Which languages are recognised?',
  'tool.ocr-pdf.faq.3.answer':
    'English and Urdu. Both are read on every page, so a document that mixes them needs no setting.',

  'tool.pdf-to-powerpoint.title': 'Convert PDF to PowerPoint online, free | MisterPDF',
  'tool.pdf-to-powerpoint.meta-description':
    'Turn a PDF into an editable PowerPoint presentation, one slide per page. Free, with no sign-up, and your file is deleted once you download the presentation.',
  'tool.pdf-to-powerpoint.heading': 'PDF to PowerPoint',
  'tool.pdf-to-powerpoint.summary':
    'Turn a PDF into a PowerPoint presentation with one slide for each page.',
  'tool.pdf-to-powerpoint.action': 'Convert to PowerPoint',
  'tool.pdf-to-powerpoint.steps.heading': 'How to convert a PDF to PowerPoint',
  'tool.pdf-to-powerpoint.steps.1': 'Choose your PDF, or drag it onto the page.',
  'tool.pdf-to-powerpoint.steps.2':
    'Press Convert to PowerPoint. Your file is uploaded and converted on our server.',
  'tool.pdf-to-powerpoint.steps.3':
    'Download your presentation. The copy on our server is deleted as you do.',
  'tool.pdf-to-powerpoint.about.heading': 'About converting PDF to PowerPoint',
  'tool.pdf-to-powerpoint.about.body':
    'Each page becomes one slide, in order, at the page\'s own shape. Text arrives as text boxes placed where it was on the page, so you can correct a word or move a heading, and pictures arrive as pictures. This works best for a PDF that was made from a presentation. A PDF of a long document, such as a report, converts too, but each slide will hold many small text boxes, one for each line. A scanned PDF has no text to convert, so make it searchable with OCR PDF first.',
  'tool.pdf-to-powerpoint.privacy.heading': 'What happens to your file',
  'tool.pdf-to-powerpoint.privacy.body':
    'PDFs cannot be converted to presentations inside a browser, so this tool uploads your file. It is converted in a sealed space with no internet access, and deleted as soon as you download the presentation. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.pdf-to-powerpoint.faq.heading': 'Questions',
  'tool.pdf-to-powerpoint.faq.1.question': 'How large a PDF can I convert?',
  'tool.pdf-to-powerpoint.faq.1.answer':
    'Up to {uploadLimit}. For a larger file, split it into parts first and convert each one.',
  'tool.pdf-to-powerpoint.faq.2.question': 'Why does some text look different from the PDF?',
  'tool.pdf-to-powerpoint.faq.2.answer':
    'The presentation uses the fonts the PDF names. If your computer does not have one of them, PowerPoint shows a similar font instead, which can be wider or narrower, so a line may run past its box. Installing the font, or choosing another for that box, fixes it.',
  'tool.pdf-to-powerpoint.faq.3.question': 'Will my PDF\'s tables and charts be editable?',
  'tool.pdf-to-powerpoint.faq.3.answer':
    'Their text will be, as separate text boxes. A table does not come back as a PowerPoint table, and a chart does not come back as a chart you can edit the numbers of. Each arrives as the lines, shapes and text that drew it.',

  // FR-201. OI-04 found the trade-off this copy states: the document is editable — paragraphs,
  // headings, lists and tables, not a page of text boxes — and it does not look like the PDF.
  // Said before the upload, with what can go missing, so nobody learns it from the download.
  'tool.pdf-to-word.title': 'Convert PDF to Word online, free | MisterPDF',
  'tool.pdf-to-word.meta-description':
    'Turn a PDF into a Word document you can edit, with real paragraphs, headings, lists and tables. Free, no sign-up, and your file is deleted after download.',
  'tool.pdf-to-word.heading': 'PDF to Word',
  'tool.pdf-to-word.summary':
    'Turn a PDF into a Word document you can edit, with its text as paragraphs, headings, lists and tables. The PDF\'s layout and fonts are not kept, so expect a plainer document.',
  'tool.pdf-to-word.action': 'Convert to Word',
  'tool.pdf-to-word.steps.heading': 'How to convert a PDF to Word',
  'tool.pdf-to-word.steps.1': 'Choose your PDF, or drag it onto the page.',
  'tool.pdf-to-word.steps.2':
    'Press Convert to Word. Your file is uploaded, and our server works out the headings, paragraphs and tables on each page.',
  'tool.pdf-to-word.steps.3':
    'Download your document and read it through. The copy on our server is deleted as you download.',
  'tool.pdf-to-word.about.heading': 'About converting PDF to Word',
  'tool.pdf-to-word.about.body':
    'A PDF records where each word is drawn, not which words make a paragraph or a heading. So this tool reads each page the way you would, works out its headings, paragraphs, lists and tables and the order they are read in, and writes a Word document built from those. The text flows: you can rewrite a paragraph and the rest moves to make room, and tables are real Word tables. What is not kept is the look of the page. Fonts, columns, colours and exact spacing give way to plain styles, so a designed document such as a CV or a brochure will need restyling. Headers and footers repeated on every page, and page numbers, are left out. Form fields become ordinary text. In a layout with columns or side panels, a line can land out of place, so read the document through. A scanned PDF has no text to convert: make it searchable with OCR PDF first.',
  'tool.pdf-to-word.privacy.heading': 'What happens to your file',
  'tool.pdf-to-word.privacy.body':
    'Working out the structure of a PDF takes more computing power than a browser has to spare, so this tool uploads your file. It is read in a sealed space with no internet access, and deleted as soon as you download the Word document. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.pdf-to-word.faq.heading': 'Questions',
  'tool.pdf-to-word.faq.1.question': 'How large a PDF can I convert?',
  'tool.pdf-to-word.faq.1.answer':
    'Up to {uploadLimit}. Reading a page takes a few seconds, so a long PDF can be too long to convert in one go. If it is, split it into parts with Split PDF and convert each one.',
  'tool.pdf-to-word.faq.2.question': 'Why doesn\'t the Word document look like my PDF?',
  'tool.pdf-to-word.faq.2.answer':
    'Because it is rebuilt from the PDF\'s structure rather than copied from its drawing. That is what makes the text editable: a copy of the drawing would put every line in a box of its own. The price is the look. The words, their order, the headings and the tables come across, and the fonts, columns and spacing do not.',
  'tool.pdf-to-word.faq.3.question': 'Could anything be missing?',
  'tool.pdf-to-word.faq.3.answer':
    'Headers and footers that repeat on every page, and page numbers, are left out on purpose. Everything else on the page should be there, but the structure is recognised rather than read from the file, and a recognition can be wrong, most often in layouts with columns or side panels. Compare the two before you send the document on.',

  // FR-210. What a rebuild can and cannot do is said before the upload: a file cut short has
  // lost what came after the cut, and nothing brings that back.
  'tool.repair-pdf.title': 'Repair a damaged PDF online, free | MisterPDF',
  'tool.repair-pdf.meta-description':
    'Fix a PDF that will not open or shows errors: rebuild its internal index and recover every page that can be read. Free, no sign-up, and your file is deleted after.',
  'tool.repair-pdf.heading': 'Repair PDF',
  'tool.repair-pdf.summary':
    'Rebuild a damaged PDF so it opens again, with every page that can still be read.',
  'tool.repair-pdf.action': 'Repair PDF',
  'tool.repair-pdf.steps.heading': 'How to repair a PDF',
  'tool.repair-pdf.steps.1': 'Choose the damaged PDF, or drag it onto the page.',
  'tool.repair-pdf.steps.2':
    'Press Repair PDF. Your file is uploaded and rebuilt on our server.',
  'tool.repair-pdf.steps.3': 'Download the repaired PDF. The copy on our server is deleted as you do.',
  'tool.repair-pdf.about.heading': 'About repairing a PDF',
  'tool.repair-pdf.about.body':
    'A PDF ends with an index that tells a reader where each page and picture is stored. When a file is cut short, or a program writes that index wrongly, readers refuse the file or show an error, even though most of it is intact. This tool reads the whole file, finds every part that is still whole, and writes a new index for them. A file whose index was only wrong comes back complete, with its title and other details. A file that was cut short comes back with the pages that were saved before the cut; what came after it is not in the file, and cannot be recovered.',
  'tool.repair-pdf.privacy.heading': 'What happens to your file',
  'tool.repair-pdf.privacy.body':
    'A damaged file is one a browser cannot safely open, so this tool uploads it. It is read in a sealed space with no internet access, and deleted as soon as you download the result. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.repair-pdf.faq.heading': 'Questions',
  'tool.repair-pdf.faq.1.question': 'How large a PDF can I repair?',
  'tool.repair-pdf.faq.1.answer':
    'Up to {uploadLimit}.',
  'tool.repair-pdf.faq.2.question': 'Why are some pages missing from the repaired file?',
  'tool.repair-pdf.faq.2.answer':
    'Because they were not in the damaged file. A download that stopped early saves only the start of the document. If you can, download the original again and repair that instead.',
  'tool.repair-pdf.faq.3.question': 'Can it open a PDF that needs a password?',
  'tool.repair-pdf.faq.3.answer':
    'Not yet. Unlock it first with Unlock PDF, then repair the unlocked copy.',

  // FR-207. Which sites a page may come from is the operator's list, and the copy says that a
  // page's links elsewhere are left out rather than promising a faithful copy of any page.
  'tool.html-to-pdf.title': 'HTML to PDF: convert a web page or HTML online, free | MisterPDF',
  'tool.html-to-pdf.meta-description':
    'Turn HTML into a PDF: paste it, upload an HTML file, or give the address of a page. Free, no sign-up, and nothing is kept after.',
  'tool.html-to-pdf.heading': 'HTML to PDF',
  'tool.html-to-pdf.summary': 'Turn HTML, or a web page, into a PDF you can keep, print or send.',
  'tool.html-to-pdf.action': 'Convert to PDF',
  'tool.html-to-pdf.steps.heading': 'How to turn HTML into a PDF',
  'tool.html-to-pdf.steps.1': 'Paste the HTML, choose an HTML file, or enter the address of the page.',
  'tool.html-to-pdf.steps.2':
    'Press Convert to PDF. The page is drawn on our server, the way a browser would print it.',
  'tool.html-to-pdf.steps.3': 'Download the PDF. What you sent is deleted from our server as you do.',
  'tool.html-to-pdf.about.heading': 'About converting HTML to PDF',
  'tool.html-to-pdf.about.body':
    'A browser on our server opens the page and prints it to A4, with its colours and background pictures, as you would from your own browser. A page that sets its own paper size keeps it. Pictures, styles and fonts the page links to are fetched only from the sites this tool lists, and never from private networks; anything else is left out, so a page that relies on other sites may look plainer than it does on screen.',
  'tool.html-to-pdf.privacy.heading': 'What happens to what you send',
  'tool.html-to-pdf.privacy.body':
    'Drawing a page needs a full browser, so this tool sends your HTML, or the address, to our server. It is drawn in a sealed space with no internet access of its own, and deleted as soon as you download the PDF. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.html-to-pdf.faq.heading': 'Questions',
  'tool.html-to-pdf.faq.1.question': 'Which web pages can I convert by address?',
  'tool.html-to-pdf.faq.1.answer':
    'Pages on the sites listed beside the address box. Other sites, and addresses inside private networks, are refused. To convert a page from anywhere else, save it from your browser as an HTML file and upload that.',
  'tool.html-to-pdf.faq.2.question': 'Why are some pictures missing from my PDF?',
  'tool.html-to-pdf.faq.2.answer':
    'Because they are on a site this tool does not fetch from. Pictures written into the HTML itself, as data, are always kept.',
  'tool.html-to-pdf.faq.3.question': 'How much HTML can I convert?',
  'tool.html-to-pdf.faq.3.answer': 'Up to {uploadLimit}, pasted or as a file.',

  // FR-203. The SRS marks this the weakest conversion of the set, and the copy says so: a PDF
  // does not record its tables, so they are recognised, and recognition can miss. The route
  // sets that expectation before the upload rather than after a disappointing download.
  'tool.pdf-to-excel.title': 'Convert PDF to Excel online, free | MisterPDF',
  'tool.pdf-to-excel.meta-description':
    'Pull the tables out of a PDF into an Excel spreadsheet, one sheet per table, with figures as numbers. Free, no sign-up, and your file is deleted after download.',
  'tool.pdf-to-excel.heading': 'PDF to Excel',
  'tool.pdf-to-excel.summary':
    'Find the tables in a PDF and put each one on its own sheet of an Excel spreadsheet. It works best on tables with clear rows and columns, so check the result against your PDF.',
  'tool.pdf-to-excel.action': 'Convert to Excel',
  'tool.pdf-to-excel.steps.heading': 'How to convert a PDF to Excel',
  'tool.pdf-to-excel.steps.1': 'Choose your PDF, or drag it onto the page.',
  'tool.pdf-to-excel.steps.2':
    'Press Convert to Excel. Your file is uploaded, and our server finds the tables on each page.',
  'tool.pdf-to-excel.steps.3':
    'Download your spreadsheet and check it against the PDF. The copy on our server is deleted as you download.',
  'tool.pdf-to-excel.about.heading': 'About converting PDF to Excel',
  'tool.pdf-to-excel.about.body':
    'A PDF records where each word is drawn on the page, not which words make up a table. So this tool looks at each page the way you would, works out where the tables are and which text sits in which row and column, and builds a spreadsheet from that. Each table gets its own sheet, named for the page it is on. Figures become numbers, so Excel can add them up, and keep the commas, decimals, percent signs and brackets the PDF showed. Headers that span several columns stay merged. Only the tables are kept: the text around them is not. Tables with ruled lines and one value per cell come out best. A table without lines, one that runs across a page break, or one with cells split over several lines can come out with rows merged or columns shifted, so compare the spreadsheet with the PDF before you rely on it.',
  'tool.pdf-to-excel.privacy.heading': 'What happens to your file',
  'tool.pdf-to-excel.privacy.body':
    'Finding tables in a PDF takes more computing power than a browser has to spare, so this tool uploads your file. It is read in a sealed space with no internet access, and deleted as soon as you download the spreadsheet. If you never download it, an automatic sweep deletes it anyway. We never keep a copy.',
  'tool.pdf-to-excel.faq.heading': 'Questions',
  'tool.pdf-to-excel.faq.1.question': 'How large a PDF can I convert?',
  'tool.pdf-to-excel.faq.1.answer':
    'Up to {uploadLimit}. Finding tables takes a few seconds a page, so a long PDF can be too long to read in one go. If it is, split out the pages with the tables on them with Split PDF, and convert those.',
  'tool.pdf-to-excel.faq.2.question': 'Will every table come out right?',
  'tool.pdf-to-excel.faq.2.answer':
    'Not always, which is why we suggest checking. The tables are recognised from how the page looks, and a recognition can be wrong: two rows read as one, or a column split in two. It is usually right on clearly ruled tables, such as financial statements, and least reliable on tables drawn without lines.',
  'tool.pdf-to-excel.faq.3.question': 'Can it read a scanned PDF?',
  'tool.pdf-to-excel.faq.3.answer':
    'Not directly. A scan is a picture of the page, with no text in it to put in the cells. Make it searchable with OCR PDF first, then convert the result, and check the figures with particular care: a misread digit is hard to spot.',

  // --- The region drawer (FR-122) ---------------------------------------------------------
  //
  // Shared, because none of it names the operation. The whole-page button is the UI-07
  // alternative: dragging out a rectangle cannot be done from a keyboard, and marking all of a
  // page can.

  'region-drawer.label': 'Page preview. Drag across it to mark an area.',
  'region-drawer.remove': 'Remove',
  'region-drawer.whole-page': 'Mark the whole page',

  // --- The signature pad (FR-118) --------------------------------------------------------
  //
  // Shared, because none of it names the operation. The alternative sentence is UI-07's: a canvas
  // cannot be operated from a keyboard, so the two other ways to sign are offered in words.

  'signature-pad.label': 'Signature drawing area',
  'signature-pad.hint': 'Draw with your finger, a pen or the mouse.',
  'signature-pad.clear': 'Clear',
  'signature-pad.alternative':
    'Cannot draw here? Type your signature or use a picture of it instead.',

  'overlay.preview.heading': 'Preview',
  'overlay.preview.pending': 'Add a PDF to see a preview of the first page.',

  'overlay.anchor.heading': 'Where to put it',
  // The nine points, named as positions on a page rather than as compass directions. A
  // screen reader reads these as the buttons' names, which is the whole of UI-07 for a grid
  // of nine small squares.
  'overlay.anchor.top-left': 'Top left',
  'overlay.anchor.top-centre': 'Top centre',
  'overlay.anchor.top-right': 'Top right',
  'overlay.anchor.middle-left': 'Middle left',
  'overlay.anchor.middle-centre': 'Centre',
  'overlay.anchor.middle-right': 'Middle right',
  'overlay.anchor.bottom-left': 'Bottom left',
  'overlay.anchor.bottom-centre': 'Bottom centre',
  'overlay.anchor.bottom-right': 'Bottom right',

  'overlay.offset.heading': 'Fine adjustment',
  // Points, named rather than abbreviated: "pt" means nothing to the audience in SRS 2.3,
  // and 72 points to the inch is the one fact that makes the number mean something.
  'overlay.offset.x': 'Move right (points)',
  'overlay.offset.y': 'Move up (points)',

  // The value is in the sentence rather than beside it in the markup, which UI-11 requires
  // for a reason that is not obvious in English: a language that writes the unit before the
  // number, or that needs a different word order, cannot be translated by a catalogue that
  // only owns the label and leaves the degree sign in a component.
  'overlay.opacity': 'Opacity: {percent}%',
  'overlay.rotation': 'Rotation: {degrees}\u00b0',
  'overlay.scale': 'Size: {percent}%',
  'overlay.reset': 'Reset position',

  // --- Batch A interface copy (D-16) ------------------------------------------------------
  //
  // The six slots a shared component renders per tool. The grid's own words — select all,
  // invert, clear, the page labels — are shared, because none of them names the operation.

  'tool.remove-pages.ui.selection.heading': 'Choose pages to remove',
  'tool.remove-pages.ui.progress.stage.process': 'Keeping the pages you want',
  'tool.remove-pages.ui.progress.stage.assemble': 'Building the finished PDF',
  'tool.remove-pages.ui.result.heading': 'Your PDF is ready',
  'tool.remove-pages.ui.result.summary.one': 'Removed {count} page.',
  'tool.remove-pages.ui.result.summary.other': 'Removed {count} pages.',

  'tool.extract-pages.ui.selection.heading': 'Choose pages to extract',
  'tool.extract-pages.ui.progress.stage.process': 'Copying the pages you chose',
  'tool.extract-pages.ui.progress.stage.assemble': 'Building your files',
  'tool.extract-pages.ui.result.heading': 'Your pages are ready',
  'tool.extract-pages.ui.result.summary.one': 'Extracted {count} page.',
  'tool.extract-pages.ui.result.summary.other': 'Extracted {count} pages.',

  'tool.organize-pages.ui.selection.heading': 'Drag pages into the order you want',
  'tool.organize-pages.ui.progress.stage.process': 'Putting the pages in order',
  'tool.organize-pages.ui.progress.stage.assemble': 'Building the rearranged PDF',
  'tool.organize-pages.ui.result.heading': 'Your rearranged PDF is ready',
  'tool.organize-pages.ui.result.summary.one': 'Rearranged {count} page.',
  'tool.organize-pages.ui.result.summary.other': 'Rearranged {count} pages.',

  'tool.rotate-pages.ui.selection.heading': 'Choose pages to rotate',
  'tool.rotate-pages.ui.progress.stage.process': 'Turning the pages',
  'tool.rotate-pages.ui.progress.stage.assemble': 'Building the finished PDF',
  'tool.rotate-pages.ui.result.heading': 'Your rotated PDF is ready',
  'tool.rotate-pages.ui.result.summary.one': 'Rotated {count} page.',
  'tool.rotate-pages.ui.result.summary.other': 'Rotated {count} pages.',
  // --- Extract pages: its own form (FR-104) ---------------------------------------------
  //
  // One tool's vocabulary, keyed under `tool.<id>.ui.*` for the reason split's is: these words
  // have no counterpart on another route, so they are neither shared text nor a slot every
  // tool must fill (D-16).

  'tool.extract-pages.ui.output.heading': 'What you want back',
  'tool.extract-pages.ui.output.single': 'One PDF',
  'tool.extract-pages.ui.output.single.hint':
    'All the pages you chose, in one document, in the order they appear now.',
  'tool.extract-pages.ui.output.separate': 'One PDF per page',
  'tool.extract-pages.ui.output.separate.hint':
    'A separate file for each page you chose, named after the page it came from.',

  'tool.extract-pages.ui.delivery.heading': 'How to get the files',
  'tool.extract-pages.ui.delivery.files': 'As separate PDFs',
  'tool.extract-pages.ui.delivery.archive': 'As one ZIP file',

  'tool.crop-pdf.ui.selection.heading': 'Choose pages to crop',
  'tool.crop-pdf.ui.progress.stage.process': 'Trimming the pages',
  'tool.crop-pdf.ui.progress.stage.assemble': 'Building the cropped PDF',
  'tool.crop-pdf.ui.result.heading': 'Your cropped PDF is ready',
  'tool.crop-pdf.ui.result.summary.one': 'Cropped {count} page.',
  'tool.crop-pdf.ui.result.summary.other': 'Cropped {count} pages.',

  'tool.add-page-numbers.ui.selection.heading': 'Choose pages to number',
  'tool.add-page-numbers.ui.progress.stage.process': 'Numbering the pages',
  'tool.add-page-numbers.ui.progress.stage.assemble': 'Building the numbered PDF',
  'tool.add-page-numbers.ui.result.heading': 'Your numbered PDF is ready',
  'tool.add-page-numbers.ui.result.summary.one': 'Numbered {count} page.',
  'tool.add-page-numbers.ui.result.summary.other': 'Numbered {count} pages.',

  'tool.add-watermark.ui.selection.heading': 'Choose pages to watermark',
  'tool.add-watermark.ui.progress.stage.process': 'Marking the pages',
  'tool.add-watermark.ui.progress.stage.assemble': 'Building the marked PDF',
  'tool.add-watermark.ui.result.heading': 'Your watermarked PDF is ready',
  'tool.add-watermark.ui.result.summary.one': 'Watermarked {count} page.',
  'tool.add-watermark.ui.result.summary.other': 'Watermarked {count} pages.',

  'tool.add-header-footer.ui.selection.heading': 'Choose pages to stamp',
  'tool.add-header-footer.ui.progress.stage.process': 'Adding the text',
  'tool.add-header-footer.ui.progress.stage.assemble': 'Building the finished PDF',
  'tool.add-header-footer.ui.result.heading': 'Your PDF is ready',
  'tool.add-header-footer.ui.result.summary.one': 'Stamped {count} page.',
  'tool.add-header-footer.ui.result.summary.other': 'Stamped {count} pages.',

  'tool.jpg-to-pdf.ui.selection.heading': 'Images to convert',
  'tool.jpg-to-pdf.ui.progress.stage.process': 'Adding the images',
  'tool.jpg-to-pdf.ui.progress.stage.assemble': 'Building the PDF',
  'tool.jpg-to-pdf.ui.result.heading': 'Your PDF is ready',
  'tool.jpg-to-pdf.ui.result.summary.one': 'Converted {count} image.',
  'tool.jpg-to-pdf.ui.result.summary.other': 'Converted {count} images.',

  'tool.pdf-to-jpg.ui.selection.heading': 'Pages to convert',
  'tool.pdf-to-jpg.ui.progress.stage.process': 'Rendering the pages',
  'tool.pdf-to-jpg.ui.progress.stage.assemble': 'Preparing the images',
  'tool.pdf-to-jpg.ui.result.heading': 'Your images are ready',
  'tool.pdf-to-jpg.ui.result.summary.one': 'Converted {count} page.',
  'tool.pdf-to-jpg.ui.result.summary.other': 'Converted {count} pages.',

  'tool.protect-pdf.ui.selection.heading': 'File to protect',
  'tool.protect-pdf.ui.progress.stage.process': 'Encrypting the document',
  'tool.protect-pdf.ui.progress.stage.assemble': 'Building the protected PDF',
  'tool.protect-pdf.ui.result.heading': 'Your protected PDF is ready',
  // Both forms are required of every tool even where only one can be reached (D-16). This
  // tool protects exactly one document, so the plural is the sentence nobody sees — written
  // once by a translator rather than missing on somebody's phone.
  'tool.protect-pdf.ui.result.summary.one': 'Protected {count} document.',
  'tool.protect-pdf.ui.result.summary.other': 'Protected {count} documents.',

  'tool.unlock-pdf.ui.selection.heading': 'File to unlock',
  'tool.unlock-pdf.ui.progress.stage.process': 'Removing the encryption',
  'tool.unlock-pdf.ui.progress.stage.assemble': 'Building the unlocked PDF',
  'tool.unlock-pdf.ui.result.heading': 'Your unlocked PDF is ready',
  'tool.unlock-pdf.ui.result.summary.one': 'Unlocked {count} document.',
  'tool.unlock-pdf.ui.result.summary.other': 'Unlocked {count} documents.',

  'tool.flatten-pdf.ui.selection.heading': 'File to flatten',
  'tool.flatten-pdf.ui.progress.stage.process': 'Drawing the fields into the pages',
  'tool.flatten-pdf.ui.progress.stage.assemble': 'Building the flattened PDF',
  'tool.flatten-pdf.ui.result.heading': 'Your flattened PDF is ready',
  'tool.flatten-pdf.ui.result.summary.one': 'Flattened {count} document.',
  'tool.flatten-pdf.ui.result.summary.other': 'Flattened {count} documents.',

  'tool.edit-metadata.ui.selection.heading': 'File to edit',
  'tool.edit-metadata.ui.progress.stage.process': 'Writing the document details',
  'tool.edit-metadata.ui.progress.stage.assemble': 'Building the updated PDF',
  'tool.edit-metadata.ui.result.heading': 'Your updated PDF is ready',
  'tool.edit-metadata.ui.result.summary.one': 'Updated {count} document.',
  'tool.edit-metadata.ui.result.summary.other': 'Updated {count} documents.',
  'tool.fill-pdf-form.ui.selection.heading': 'Form to fill',
  'tool.fill-pdf-form.ui.progress.stage.process': 'Writing your answers into the form',
  'tool.fill-pdf-form.ui.progress.stage.assemble': 'Building the filled PDF',
  'tool.fill-pdf-form.ui.result.heading': 'Your filled form is ready',
  'tool.fill-pdf-form.ui.result.summary.one': 'Filled {count} form.',
  'tool.fill-pdf-form.ui.result.summary.other': 'Filled {count} forms.',
  'tool.sign-pdf.ui.selection.heading': 'File to sign',
  'tool.sign-pdf.ui.progress.stage.process': 'Placing your signature',
  'tool.sign-pdf.ui.progress.stage.assemble': 'Building the signed PDF',
  'tool.sign-pdf.ui.result.heading': 'Your signed PDF is ready',
  'tool.sign-pdf.ui.result.summary.one': 'Signed {count} document.',
  'tool.sign-pdf.ui.result.summary.other': 'Signed {count} documents.',
  'tool.compress-pdf.ui.selection.heading': 'File to compress',
  'tool.compress-pdf.ui.progress.stage.process': 'Shrinking the pictures',
  'tool.compress-pdf.ui.progress.stage.assemble': 'Building the smaller PDF',
  'tool.compress-pdf.ui.result.heading': 'Your compressed PDF is ready',
  'tool.compress-pdf.ui.result.summary.one': 'Compressed {count} document.',
  'tool.compress-pdf.ui.result.summary.other': 'Compressed {count} documents.',
  'tool.redact-pdf.ui.selection.heading': 'File to redact',
  'tool.redact-pdf.ui.progress.stage.process': 'Removing what you marked',
  'tool.redact-pdf.ui.progress.stage.assemble': 'Building the redacted PDF',
  'tool.redact-pdf.ui.result.heading': 'Your redacted PDF is ready',
  'tool.redact-pdf.ui.result.summary.one': 'Redacted {count} page. Look through it before you send it.',
  'tool.redact-pdf.ui.result.summary.other':
    'Redacted {count} pages. Look through them before you send it.',
  'tool.pdf-to-text.ui.selection.heading': 'File to extract text from',
  'tool.pdf-to-text.ui.progress.stage.process': 'Reading the text on each page',
  'tool.pdf-to-text.ui.progress.stage.assemble': 'Writing the text file',
  'tool.pdf-to-text.ui.result.heading': 'Your text file is ready',
  'tool.pdf-to-text.ui.result.summary.one': 'Extracted the text of {count} document.',
  'tool.pdf-to-text.ui.result.summary.other': 'Extracted the text of {count} documents.',
  'tool.pdf-to-markdown.ui.selection.heading': 'File to convert to Markdown',
  'tool.pdf-to-markdown.ui.progress.stage.process': 'Reading the text and its layout',
  'tool.pdf-to-markdown.ui.progress.stage.assemble': 'Writing the Markdown file',
  'tool.pdf-to-markdown.ui.result.heading': 'Your Markdown file is ready',
  'tool.pdf-to-markdown.ui.result.summary.one': 'Converted {count} document to Markdown.',
  'tool.pdf-to-markdown.ui.result.summary.other': 'Converted {count} documents to Markdown.',
  'tool.compare-pdf.ui.selection.heading': 'Files to compare',
  'tool.compare-pdf.ui.progress.stage.process': 'Reading the text of both documents',
  'tool.compare-pdf.ui.progress.stage.assemble': 'Lining up the differences',
  'tool.compare-pdf.ui.result.heading': 'Your comparison is ready',
  'tool.compare-pdf.ui.result.summary.one': 'Compared {count} document.',
  'tool.compare-pdf.ui.result.summary.other':
    'Compared {count} documents. Download the comparison to keep it or send it on.',
  'tool.word-to-pdf.ui.selection.heading': 'Document to convert',
  'tool.word-to-pdf.ui.progress.stage.process': 'Converting your document',
  'tool.word-to-pdf.ui.progress.stage.assemble': 'Building the PDF',
  'tool.word-to-pdf.ui.result.heading': 'Your PDF is ready',
  'tool.word-to-pdf.ui.result.summary.one': 'Converted {count} document to PDF.',
  'tool.word-to-pdf.ui.result.summary.other': 'Converted {count} documents to PDF.',
  'tool.excel-to-pdf.ui.selection.heading': 'Spreadsheet to convert',
  'tool.excel-to-pdf.ui.progress.stage.process': 'Converting your spreadsheet',
  'tool.excel-to-pdf.ui.progress.stage.assemble': 'Building the PDF',
  'tool.excel-to-pdf.ui.result.heading': 'Your PDF is ready',
  'tool.excel-to-pdf.ui.result.summary.one': 'Converted {count} spreadsheet to PDF.',
  'tool.excel-to-pdf.ui.result.summary.other': 'Converted {count} spreadsheets to PDF.',
  'tool.powerpoint-to-pdf.ui.selection.heading': 'Presentation to convert',
  'tool.powerpoint-to-pdf.ui.progress.stage.process': 'Converting your slides',
  'tool.powerpoint-to-pdf.ui.progress.stage.assemble': 'Building the PDF',
  'tool.powerpoint-to-pdf.ui.result.heading': 'Your PDF is ready',
  'tool.powerpoint-to-pdf.ui.result.summary.one': 'Converted {count} presentation to PDF.',
  'tool.powerpoint-to-pdf.ui.result.summary.other': 'Converted {count} presentations to PDF.',
  'tool.ocr-pdf.ui.selection.heading': 'Scan to read',
  'tool.ocr-pdf.ui.progress.stage.process': 'Reading the text on each page',
  'tool.ocr-pdf.ui.progress.stage.assemble': 'Laying the text over your pages',
  'tool.ocr-pdf.ui.result.heading': 'Your searchable PDF is ready',
  'tool.ocr-pdf.ui.result.summary.one': 'Recognised the text in {count} document.',
  'tool.ocr-pdf.ui.result.summary.other': 'Recognised the text in {count} documents.',
  'tool.pdf-to-powerpoint.ui.selection.heading': 'PDF to convert',
  'tool.pdf-to-powerpoint.ui.progress.stage.process': 'Turning your pages into slides',
  'tool.pdf-to-powerpoint.ui.progress.stage.assemble': 'Building the presentation',
  'tool.pdf-to-powerpoint.ui.result.heading': 'Your presentation is ready',
  'tool.pdf-to-powerpoint.ui.result.summary.one': 'Converted {count} PDF to PowerPoint.',
  'tool.pdf-to-powerpoint.ui.result.summary.other': 'Converted {count} PDFs to PowerPoint.',
  'tool.pdf-to-word.ui.selection.heading': 'PDF to convert',
  'tool.pdf-to-word.ui.progress.stage.process': 'Reading the headings, paragraphs and tables',
  'tool.pdf-to-word.ui.progress.stage.assemble': 'Building the Word document',
  'tool.pdf-to-word.ui.result.heading': 'Your Word document is ready. Read it through',
  'tool.pdf-to-word.ui.result.summary.one': 'Converted {count} PDF to Word.',
  'tool.pdf-to-word.ui.result.summary.other': 'Converted {count} PDFs to Word.',
  'tool.html-to-pdf.ui.selection.heading': 'HTML to convert',
  'tool.html-to-pdf.ui.progress.stage.process': 'Drawing the page',
  'tool.html-to-pdf.ui.progress.stage.assemble': 'Writing the PDF',
  'tool.html-to-pdf.ui.result.heading': 'Your PDF is ready',
  'tool.html-to-pdf.ui.result.summary.one': 'Made {count} PDF.',
  'tool.html-to-pdf.ui.result.summary.other': 'Made {count} PDFs.',
  'tool.repair-pdf.ui.selection.heading': 'PDF to repair',
  'tool.repair-pdf.ui.progress.stage.process': 'Finding every part of the file that is still whole',
  'tool.repair-pdf.ui.progress.stage.assemble': 'Writing the repaired PDF',
  'tool.repair-pdf.ui.result.heading': 'Your repaired PDF is ready',
  'tool.repair-pdf.ui.result.summary.one': 'Repaired {count} PDF.',
  'tool.repair-pdf.ui.result.summary.other': 'Repaired {count} PDFs.',
  'tool.pdf-to-excel.ui.selection.heading': 'PDF to convert',
  'tool.pdf-to-excel.ui.progress.stage.process': 'Finding the tables on each page',
  'tool.pdf-to-excel.ui.progress.stage.assemble': 'Building the spreadsheet',
  'tool.pdf-to-excel.ui.result.heading': 'Your spreadsheet is ready. Check it against the PDF',
  'tool.pdf-to-excel.ui.result.summary.one': 'Converted the tables in {count} PDF to Excel.',
  'tool.pdf-to-excel.ui.result.summary.other': 'Converted the tables in {count} PDFs to Excel.',
  // The name of each sheet in the workbook PDF to Excel writes: the page its table was found on,
  // and which table on that page. Excel allows 31 characters and no : \ / ? * [ ].
  'tool.pdf-to-excel.output.sheet-name': 'Page {page} table {table}',
  'tool.scan-to-pdf.ui.selection.heading': 'Pages to scan',
  'tool.scan-to-pdf.ui.progress.stage.process': 'Finding and straightening each page',
  'tool.scan-to-pdf.ui.progress.stage.assemble': 'Building the PDF',
  'tool.scan-to-pdf.ui.result.heading': 'Your scanned PDF is ready',
  'tool.scan-to-pdf.ui.result.summary.one': 'Scanned {count} page into a PDF.',
  'tool.scan-to-pdf.ui.result.summary.other': 'Scanned {count} pages into a PDF.',

  // --- Rotate PDF: its own form (FR-106) ------------------------------------------------

  'tool.rotate-pages.ui.turn.heading': 'Which way to turn',
  // Not "90 degrees clockwise". Nobody thinks in degrees about a page on a screen, and the
  // tool turns relative to how the page is facing now, so "right" is literally what happens.
  'tool.rotate-pages.ui.turn.left': 'Turn left',
  'tool.rotate-pages.ui.turn.right': 'Turn right',
  'tool.rotate-pages.ui.turn.half': 'Turn upside down',

  // --- Crop PDF: its own form (FR-107) --------------------------------------------------

  'tool.crop-pdf.ui.region.heading': 'Which part of the page to keep',
  'tool.crop-pdf.ui.size.heading': 'How much to keep',
  // Percentages rather than millimetres or points, because the box is a proportion of the
  // page and saying so in the unit is what stops somebody expecting a fixed measurement.
  'tool.crop-pdf.ui.size.width': 'Width (% of the page)',
  'tool.crop-pdf.ui.size.height': 'Height (% of the page)',
  'tool.crop-pdf.ui.nudge.x': 'Move right (% of the page)',
  'tool.crop-pdf.ui.nudge.y': 'Move up (% of the page)',
  // --- Add page numbers: its own form (FR-108) ------------------------------------------

  'tool.add-page-numbers.ui.position.heading': 'Where the number goes',
  'tool.add-page-numbers.ui.format.heading': 'What it says',
  // Each format is a label somebody reads and a template drawn into their document. The
  // template is the translated artefact: a German catalogue changes what appears on the page,
  // which is not something a format name in code could ever have allowed.
  'tool.add-page-numbers.ui.format.plain': '1',
  'tool.add-page-numbers.ui.format.plain.template': '{n}',
  'tool.add-page-numbers.ui.format.of-total': '1 of 10',
  'tool.add-page-numbers.ui.format.of-total.template': '{n} of {total}',
  'tool.add-page-numbers.ui.format.page-number': 'Page 1',
  'tool.add-page-numbers.ui.format.page-number.template': 'Page {n}',
  'tool.add-page-numbers.ui.format.page-of-total': 'Page 1 of 10',
  'tool.add-page-numbers.ui.format.page-of-total.template': 'Page {n} of {total}',

  'tool.add-page-numbers.ui.start-at': 'First page is numbered',
  'tool.add-page-numbers.ui.font-size': 'Text size (points)',

  // --- Add watermark: its own form (FR-109) ---------------------------------------------

  'tool.add-watermark.ui.position.heading': 'Where the watermark goes',
  'tool.add-watermark.ui.kind.heading': 'What to stamp',
  'tool.add-watermark.ui.kind.text': 'Text',
  'tool.add-watermark.ui.kind.image': 'An image',

  'tool.add-watermark.ui.text.label': 'Watermark text',
  'tool.add-watermark.ui.text.placeholder': 'DRAFT',
  'tool.add-watermark.ui.font-size': 'Text size (points)',

  'tool.add-watermark.ui.image.heading': 'Watermark image',
  'tool.add-watermark.ui.image.prompt': 'Add a PNG or JPEG to stamp on the pages.',
  'tool.add-watermark.ui.image.chosen': 'Image added.',
  'tool.add-watermark.ui.image.needed': 'Add an image to continue, or stamp text instead.',

  'tool.add-watermark.ui.tiling.heading': 'Repeat across the page',
  'tool.add-watermark.ui.tiling.enabled': 'Repeat the watermark in a grid',
  'tool.add-watermark.ui.tiling.columns': 'How many across',
  'tool.add-watermark.ui.tiling.rows': 'How many down',

  'tool.add-watermark.ui.not-security':
    'A watermark sits on top of the page and can be removed by anybody with a PDF editor. It marks a copy; it does not protect one.',

  // --- Add header and footer: its own form (FR-110) -------------------------------------

  'tool.add-header-footer.ui.header.heading': 'Header',
  'tool.add-header-footer.ui.header.enabled': 'Add a header',
  'tool.add-header-footer.ui.header.label': 'Header text',
  'tool.add-header-footer.ui.header.placeholder': 'Quarterly report',
  'tool.add-header-footer.ui.header.position': 'Where the header goes',

  'tool.add-header-footer.ui.footer.heading': 'Footer',
  'tool.add-header-footer.ui.footer.enabled': 'Add a footer',
  'tool.add-header-footer.ui.footer.label': 'Footer text',
  'tool.add-header-footer.ui.footer.position': 'Where the footer goes',
  // A real template, drawn into the document, which is why the words are here and not in the
  // tool: a footer reading "Page" is English inside somebody's file (UI-11).
  'tool.add-header-footer.ui.footer.template': 'Page {n} of {total}',

  'tool.add-header-footer.ui.font-size': 'Text size (points)',
  'tool.add-header-footer.ui.start-at': 'First page is numbered',

  'tool.add-header-footer.ui.date.label': 'Date to insert',

  // The token names themselves are passed in as {token}, not written out here. They are
  // syntax the tool matches on rather than words, so a translator must not be able to
  // mistype one — and the sentence around them is theirs to order as their language needs.
  'tool.add-header-footer.ui.tokens.heading': 'Type these to fill them in per page',
  'tool.add-header-footer.ui.tokens.n': 'Type {token} for the page number.',
  'tool.add-header-footer.ui.tokens.total': 'Type {token} for the last number in the run.',
  'tool.add-header-footer.ui.tokens.pages': 'Type {token} for how many pages the document has.',
  'tool.add-header-footer.ui.tokens.date': 'Type {token} for the date you set below.',

  'tool.add-header-footer.ui.none': 'Switch on a header or a footer to continue.',

  // --- JPG to PDF: its own form (FR-111) ------------------------------------------------

  'tool.jpg-to-pdf.ui.page-size.heading': 'Page size',
  'tool.jpg-to-pdf.ui.page-size.a4': 'A4',
  'tool.jpg-to-pdf.ui.page-size.letter': 'Letter',
  // Not "original size": the page takes the image's shape, which is a different claim from
  // keeping its resolution, and the image's own pixels are what decide the page's dimensions.
  'tool.jpg-to-pdf.ui.page-size.fit': 'Match each image',

  'tool.jpg-to-pdf.ui.orientation.heading': 'Orientation',
  'tool.jpg-to-pdf.ui.orientation.portrait': 'Portrait',
  'tool.jpg-to-pdf.ui.orientation.landscape': 'Landscape',
  'tool.jpg-to-pdf.ui.orientation.ignored':
    'Each page takes the shape of its own image, so orientation does not apply.',

  'tool.jpg-to-pdf.ui.margin': 'Margin in points, 72 to the inch',

  // --- PDF to JPG (FR-112) -----------------------------------------------------------------
  //
  // The two budget sentences are the interface half of HW-02. `budget.warning` is shown while
  // the choice is still changeable and names the fix; `budget.refusal` is what the user reads
  // when a run was refused, and says the same thing in the past tense, because by then the
  // advice to choose differently is the only advice there is.
  'tool.pdf-to-jpg.ui.resolution.heading': 'Resolution',
  'tool.pdf-to-jpg.ui.resolution.note':
    'Higher means larger images, not better pages. 150 is right for most work.',
  'tool.pdf-to-jpg.ui.resolution.screen': '72 dpi, for screens',
  'tool.pdf-to-jpg.ui.resolution.print': '150 dpi, for reading and printing',
  'tool.pdf-to-jpg.ui.resolution.high': '300 dpi, for print quality',
  'tool.pdf-to-jpg.ui.budget.warning':
    'These {count} pages at this resolution are likely to be more than your browser can hold. Choose fewer pages or a lower resolution.',
  'tool.pdf-to-jpg.ui.budget.refusal':
    'There was not enough memory to convert these pages at this resolution. Choose fewer pages or a lower resolution and try again.',
  'tool.pdf-to-jpg.ui.estimate': 'About {size} in total',

  // --- Protect PDF: its own form (FR-116, LEG-04) ---------------------------------------
  //
  // Two passwords and four permissions. The three notes are the load-bearing part: FR-116's
  // trap is that an empty owner password with AES-256 leaves the document openable by anybody,
  // so an omitted one becomes the user's password and the permissions stop being enforceable
  // against whoever can open it. Saying that where the flags are set is the difference between
  // a control that works and a control somebody trusted.

  'tool.protect-pdf.ui.password.heading': 'Password',
  'tool.protect-pdf.ui.password.user': 'Password to open the document',
  'tool.protect-pdf.ui.password.user.hint':
    'Anyone who opens the document will need this. Leave it empty to let anybody open the file and still apply the restrictions below.',
  'tool.protect-pdf.ui.password.confirm': 'Type it again',
  'tool.protect-pdf.ui.password.mismatch': 'The two passwords are different.',
  'tool.protect-pdf.ui.password.owner': 'Owner password, for full rights',
  'tool.protect-pdf.ui.password.owner.note':
    'Leave this empty and it becomes the same as the password above, which is what most people want. The restrictions then apply to anybody who can open the document, including you.',
  // The engine limitation, stated rather than presented as a mysterious refusal.
  'tool.protect-pdf.ui.password.unusable':
    'A password cannot begin with a dash. Everything else, spaces and other alphabets included, is fine.',
  'tool.protect-pdf.ui.password.needed': 'Type a password to continue.',

  'tool.protect-pdf.ui.permissions.heading': 'What the recipient may do',
  'tool.protect-pdf.ui.permissions.note':
    'Readers are asked to honour these and most of them do, but the content stays readable to anything that can open the file. Treat them as an instruction rather than a lock.',
  'tool.protect-pdf.ui.permissions.printing': 'Print the document',
  'tool.protect-pdf.ui.permissions.copying': 'Copy text and images out of it',
  'tool.protect-pdf.ui.permissions.modifying': 'Change the content, fill forms, reorder pages',
  'tool.protect-pdf.ui.permissions.annotating': 'Add comments and mark-up',
  'tool.protect-pdf.ui.encryption.note':
    'Encrypted with AES-256, the strongest the PDF format defines. Reading the document aloud is never restricted, so a screen reader always works.',

  // --- Unlock PDF: its own form (FR-117, LEG-04) ----------------------------------------
  //
  // One field and the two statements LEG-04 is about. They are beside the field rather than only
  // in the page copy because somebody who scrolled straight to the form is exactly the person
  // they are for.

  'tool.unlock-pdf.ui.password.heading': 'Password',
  'tool.unlock-pdf.ui.password.label': 'The password this document opens with',
  'tool.unlock-pdf.ui.password.hint':
    'The owner password works here too, if that is the one you have.',
  'tool.unlock-pdf.ui.password.needed': 'Type the password to continue.',
  'tool.unlock-pdf.ui.authorisation':
    'You need the password, and you need to be allowed to remove it. If this document is not yours, ask whoever it belongs to first.',
  'tool.unlock-pdf.ui.no-recovery':
    'A forgotten password cannot be recovered, here or anywhere. Nothing on this site guesses passwords or tries lists of them.',

  // --- Flatten PDF: what to flatten (FR-120) --------------------------------------------
  //
  // Three choices and a warning. The warning is not a courtesy: flattening is the one operation
  // in the product whose result silently lacks something the input had, and the interface is the
  // last place anybody will read that before it happens.

  'tool.flatten-pdf.ui.target.heading': 'What to flatten',
  'tool.flatten-pdf.ui.target.everything': 'Everything: form fields, signatures and comments',
  'tool.flatten-pdf.ui.target.form-fields': 'Form fields only, keeping comments editable',
  'tool.flatten-pdf.ui.target.annotations': 'Comments and stamps only, keeping the form fillable',
  'tool.flatten-pdf.ui.target.note':
    'Anything hidden in the document stays hidden, and links keep working.',
  'tool.flatten-pdf.ui.irreversible':
    'This cannot be undone. The fields stop being fields, so keep the original if the answers may still change.',

  // --- Edit metadata: the four fields and the two actions (FR-121) -----------------------
  //
  // The labels are the plain words rather than the specification's: a PDF calls them Title,
  // Author, Subject and Keywords, and three of those are what anybody would say anyway. "Subject"
  // is the odd one and is labelled as the description it actually is.

  'tool.edit-metadata.ui.fields.heading': 'Document details',
  'tool.edit-metadata.ui.title': 'Title',
  'tool.edit-metadata.ui.author': 'Author',
  'tool.edit-metadata.ui.subject': 'Subject or description',
  'tool.edit-metadata.ui.keywords': 'Keywords',
  'tool.edit-metadata.ui.keywords.hint':
    'Separate them however you like. They are stored as one line, exactly as you type it.',
  'tool.edit-metadata.ui.reading': 'Reading what this document says about itself.',
  'tool.edit-metadata.ui.action.write': 'Change these details',
  'tool.edit-metadata.ui.action.strip': 'Remove all of it instead',
  'tool.edit-metadata.ui.strip.note':
    'Removes the title, author, subject, keywords, the producing software, both dates and the hidden copy modern software writes beside them.',
  'tool.edit-metadata.ui.unchanged': 'Clear a box to remove that detail from the document.',

  // --- Fill PDF form: the frame around the form's own fields (FR-119) ---------------------
  //
  // The fields are labelled by the document. What is here is everything the document cannot
  // say: which page a field is on, which ones must be filled, which ones cannot be changed, and
  // the two warnings a person would otherwise learn the hard way.

  'tool.fill-pdf-form.ui.reading': 'Finding the fields in this form.',
  'tool.fill-pdf-form.ui.fields.heading': 'Fields in this form',
  'tool.fill-pdf-form.ui.page': 'Page {page}',
  'tool.fill-pdf-form.ui.required': 'Required',
  'tool.fill-pdf-form.ui.read-only': 'Locked by the form',
  'tool.fill-pdf-form.ui.max-length': 'Up to {count} characters',
  'tool.fill-pdf-form.ui.choose': 'Choose one',
  'tool.fill-pdf-form.ui.radio.clear': 'None of these',
  'tool.fill-pdf-form.ui.password.note':
    'This field hides what you type, but the answer is stored in the document as ordinary text.',
  'tool.fill-pdf-form.ui.unmet.one': '{count} required field is still empty.',
  'tool.fill-pdf-form.ui.unmet.other': '{count} required fields are still empty.',
  'tool.fill-pdf-form.ui.hybrid':
    'This form also carries an older kind of form data. It will be removed, so that every reader shows the answers you enter here.',
  'tool.fill-pdf-form.ui.signature-fields':
    'This form also has a place for a signature. Fill it in here, then use Sign PDF to sign it.',

  // --- Sign PDF: making a signature and putting it somewhere (FR-118) ---------------------

  'tool.sign-pdf.ui.reading': 'Looking for a signature box in this document.',
  'tool.sign-pdf.ui.method.heading': 'Your signature',
  'tool.sign-pdf.ui.method.draw': 'Draw it',
  'tool.sign-pdf.ui.method.type': 'Type it',
  'tool.sign-pdf.ui.method.upload': 'Use a picture of it',
  'tool.sign-pdf.ui.type.label': 'Your name, as you sign it',
  'tool.sign-pdf.ui.font-size': 'Size',
  'tool.sign-pdf.ui.upload.prompt':
    'Add a PNG or JPG of your signature, by dropping it in with the PDF or choosing it now.',
  'tool.sign-pdf.ui.upload.chosen': 'Using the picture you added.',
  'tool.sign-pdf.ui.target.heading': 'Where it goes',
  'tool.sign-pdf.ui.target.page': 'Where I put it',
  'tool.sign-pdf.ui.target.field': 'In the signature box on page {page}',
  'tool.sign-pdf.ui.field.note': 'Your signature will be sized to fit inside the box.',
  'tool.sign-pdf.ui.page.label': 'Page to sign',
  'tool.sign-pdf.ui.page.option': 'Page {page}',
  'tool.sign-pdf.ui.position.heading': 'Where to put your signature',
  'tool.sign-pdf.ui.needed': 'Add your signature to continue.',
  'tool.sign-pdf.ui.not-digital':
    'This puts a picture of your signature on the page. It is not a digital signature: it does not prove who signed, or that the document has not changed since.',

  // --- Compress PDF: levels and the size report (FR-115) ----------------------------------

  'tool.compress-pdf.ui.level.heading': 'How much to compress',
  'tool.compress-pdf.ui.level.light': 'Light',
  'tool.compress-pdf.ui.level.light.hint': 'Pictures stay sharp enough to print.',
  'tool.compress-pdf.ui.level.balanced': 'Recommended',
  'tool.compress-pdf.ui.level.balanced.hint': 'For email, the web and most upload forms.',
  'tool.compress-pdf.ui.level.strong': 'Strong',
  'tool.compress-pdf.ui.level.strong.hint': 'The smallest file. Pictures look softer; best for reading on screen.',
  'tool.compress-pdf.ui.note':
    'The saving comes from the photos and scans in your PDF. A document that is mostly text may only get a little smaller.',
  'tool.compress-pdf.ui.report.heading': 'Size',
  'tool.compress-pdf.ui.report.original': 'Before: {size}',
  'tool.compress-pdf.ui.report.result': 'After: {size}',
  'tool.compress-pdf.ui.report.saved': '{percent}% smaller',
  'tool.compress-pdf.ui.report.none':
    "This PDF couldn't be made any smaller, so the download is your original file, unchanged.",

  // --- Redact PDF: marking areas (FR-122) -------------------------------------------------

  'tool.redact-pdf.ui.page.label': 'Page to mark',
  'tool.redact-pdf.ui.page.option': 'Page {page}',
  'tool.redact-pdf.ui.draw.heading': 'Mark what to remove',
  'tool.redact-pdf.ui.draw.hint':
    'Drag across anything you want removed. Every area you mark will be painted black and deleted from the file.',
  'tool.redact-pdf.ui.drawing-page': 'Drawing the page.',
  'tool.redact-pdf.ui.marked.heading': 'Marked for removal',
  'tool.redact-pdf.ui.marked.item': 'Page {page}, area {position}',
  'tool.redact-pdf.ui.marked.none': 'Nothing is marked yet.',
  'tool.redact-pdf.ui.needed': 'Mark at least one area to continue.',
  'tool.redact-pdf.ui.pictures':
    'Pages you redact are turned into pictures, so their text can no longer be selected or searched. That is what makes the marked content gone rather than hidden. Pages you do not mark are left as they are.',
  'tool.redact-pdf.ui.not-removed':
    "This does not change the document's title, author or other properties, its bookmarks, or attached files. Check those separately if they could mention what you are removing.",

  'tool.crop-pdf.ui.not-redaction':
    'Cropping hides the rest of the page. It does not delete it, and text outside the area can still be copied out of the file. Use Redact PDF to remove content for good.',

  // --- Compare PDF: order and the report (FR-125) ------------------------------------------

  'tool.compare-pdf.ui.before': 'Earlier version',
  'tool.compare-pdf.ui.after': 'Later version',
  'tool.compare-pdf.ui.swap': 'Swap them',
  'tool.compare-pdf.ui.needed': 'Add two PDFs to compare them.',
  'tool.compare-pdf.ui.report.title': 'Comparison',
  'tool.compare-pdf.ui.report.identical':
    'The two documents have the same text. Nothing was removed or added.',
  'tool.compare-pdf.ui.report.summary': 'Words removed: {removed}. Words added: {added}.',
  'tool.compare-pdf.ui.report.page': 'p. {page}',

  // --- Scan to PDF: the camera, the pages and the options (FR-126, HW-01) ------------------

  'tool.scan-to-pdf.ui.camera.start': 'Use the camera',
  'tool.scan-to-pdf.ui.camera.starting': 'Starting the camera.',
  'tool.scan-to-pdf.ui.camera.preview': 'Camera preview',
  'tool.scan-to-pdf.ui.camera.hint':
    'Lay the page on a darker surface and fit all four corners in the picture.',
  'tool.scan-to-pdf.ui.camera.capture': 'Take picture',
  'tool.scan-to-pdf.ui.camera.replace': 'Retake page {page}',
  'tool.scan-to-pdf.ui.camera.done': 'Done',
  'tool.scan-to-pdf.ui.camera.denied':
    'The camera was not allowed, so add photos of your pages instead. To use the camera, allow it in your browser\'s settings and try again.',
  'tool.scan-to-pdf.ui.camera.unavailable':
    'There is no camera this page can use, so add photos of your pages instead.',
  'tool.scan-to-pdf.ui.pages.heading': 'Pages, in order',
  'tool.scan-to-pdf.ui.pages.item': 'Page {page}',
  'tool.scan-to-pdf.ui.pages.retake': 'Retake',
  'tool.scan-to-pdf.ui.needed': 'Take or add at least one picture to continue.',
  'tool.scan-to-pdf.ui.straighten': 'Find the edges of each page and straighten it',
  'tool.scan-to-pdf.ui.straighten.hint':
    'Pictures where no page edge can be found are kept whole. Turn this off if a page is being cut wrongly.',
  'tool.scan-to-pdf.ui.size.heading': 'Page size',
  'tool.scan-to-pdf.ui.size.a4': 'A4',
  'tool.scan-to-pdf.ui.size.letter': 'Letter',
  'tool.scan-to-pdf.ui.size.fit': 'The same shape as the picture',
});
