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
  // UI-09, and the product's whole differentiator. In the pre-rendered document, so it is
  // read before anything is chosen rather than appearing once work starts.
  'intake.no-upload-notice': 'Your files are not uploaded. Everything happens on your device.',
  // FR-200's disclosure, for the tiers that cannot keep the file on the device. No retention
  // figure in the words: the period is runtime-configurable (DC-09) and a number written into
  // prose is a number that goes stale silently. The route's own privacy section states it.
  'intake.upload-notice':
    'This tool converts on our server, so your file is uploaded. It is deleted as soon as you have downloaded the result.',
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

  // Results (UI-05). The heading and the sentence about what came out are per tool; these
  // are the controls.
  'result.download': 'Download',
  'result.download-all': 'Download all as a ZIP',
  'result.start-over': 'Start again',

  // --- The site itself (DC-03) ----------------------------------------------------------
  //
  // The index, which is a list of what exists and nothing more. The explanatory content
  // lives on the tool routes, which is where visitors arrive and where FR-502 applies.

  'site.title': 'MisterPDF — free PDF tools that run in your browser',
  'site.meta-description':
    'Merge, split and edit PDF files without uploading them. Every tool here runs inside your own browser, so your documents never leave your device. Free, no sign-up.',

  'site.heading': 'PDF tools that run on your device',
  'site.summary':
    'Pick a tool below. Your files are processed by your own browser, not by a server, so nothing you open here is uploaded anywhere.',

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
});
