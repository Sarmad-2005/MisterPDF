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
});
