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
  // Shared across every tool. The words do not change with the operation, and thirty
  // copies of "Download" is thirty chances for one of them to go untranslated (UI-11).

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
  'intake.no-script':
    'This tool needs JavaScript switched on, because your files are processed by your own device rather than on a server. Nothing about this page uploads your files.',

  // The selection, and its order (FR-101).
  'selection.heading': 'Files to merge',
  'selection.count.one': '{count} file selected',
  'selection.count.other': '{count} files selected',
  'selection.reorder-hint': 'Drag a file to move it. The finished PDF follows this order.',
  'selection.needs-more': 'Add one more file to merge.',
  'selection.move-up': 'Move up',
  'selection.move-down': 'Move down',
  'selection.remove': 'Remove',
  'selection.clear': 'Remove all',
  'selection.position': 'Position {position} of {total}',

  'rejection.heading': 'Some files were not added',
  'rejection.dismiss': 'Dismiss',

  // Running (UI-04).
  'action.cancel': 'Cancel',
  'progress.stage.load': 'Reading your files',
  'progress.stage.process': 'Copying pages',
  'progress.stage.assemble': 'Building the finished file',
  'progress.count': '{completed} of {total}',
  'progress.working': 'Working',
  // Cancelling is not a failure, so it does not read like one. The reassurance is the
  // point: the user still has everything they started with.
  'progress.cancelled': 'Stopped. Your files are still here, unchanged.',

  // Results (UI-05).
  'result.heading': 'Your file is ready',
  'result.summary': 'Merged {count} files into one document.',
  'result.download': 'Download',
  'result.download-all': 'Download all as a ZIP',
  'result.start-over': 'Start again',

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
});
