/**
 * What a protected document still permits — FR-116.
 *
 * FR-116 asks for "permission flags", and a PDF's permission bits are a longer list than any
 * interface should offer: printing at two qualities, modification, assembly, form filling,
 * annotation, text extraction, and extraction for accessibility, each a separate bit in the
 * encryption dictionary (ISO 32000-1, 7.6.3.2, Table 22).
 *
 * Four of them are what a person actually decides about, and the rest follow from those four.
 *
 * ## Why four flags and not seven
 *
 * Because the other three cannot be answered independently by anyone who is not reading the
 * specification while they do it. "May the document be assembled?" is a question about
 * inserting and rotating pages, which nobody separates from modifying; "may forms be filled?"
 * is modification of a kind, and a document whose forms may be filled but which may not be
 * modified is a distinction with no interface. So `modifying` carries all three, and the
 * mapping below is where that is written down rather than inside the tool.
 *
 * Accessibility extraction is deliberately **never restricted**. The bit exists, qpdf will set
 * it, and turning it off stops a screen reader reading the document to somebody who cannot see
 * it. UI-07 is the accessibility requirement and this is the one place in the product where a
 * user could be handed a control that breaks it for a third party; the answer is not to offer
 * the control. Modern readers largely ignore the bit, which is an argument for not offering it
 * rather than for offering it harmlessly.
 *
 * ## Why these are qpdf's fine-grained flags rather than `--modify=`
 *
 * qpdf offers `--modify=all|annotate|form|assembly|none` as a shorthand that sets several bits
 * at once, and combining it with the finer flags makes the result depend on the order the
 * options appear in. The fine-grained flags compose without an ordering rule, so a reader of
 * this file can see which bit each of the four decisions sets without also knowing how qpdf
 * resolves a conflict.
 */

/**
 * What the recipient of a protected document may still do with it.
 *
 * Every field is required. An optional flag would make "permitted" the default for anything
 * forgotten, which is the wrong default for a tool whose purpose is restriction — the same
 * argument `maximumDocuments` makes for being `number | 'unbounded'` rather than optional.
 */
export interface DocumentPermissions {
  /** Print at full quality. Denied, qpdf also denies the degraded-quality print bit. */
  readonly printing: boolean;
  /** Copy text and graphics out of the document (ISO 32000-1 calls this extraction). */
  readonly copying: boolean;
  /** Change the content: edit it, fill its forms, insert or rotate its pages. */
  readonly modifying: boolean;
  /** Add comments and mark-up without changing the content underneath. */
  readonly annotating: boolean;
}

/** Everything allowed, which is what a document protected only by a password permits. */
export const ALL_PERMITTED: DocumentPermissions = Object.freeze({
  printing: true,
  copying: true,
  modifying: true,
  annotating: true,
});

/**
 * The qpdf options that express one set of permissions.
 *
 * Every flag is emitted, including the permissive value, rather than only the restrictions.
 * Leaving one out would mean relying on qpdf's default for that bit, which is a second place
 * the answer lives and the one that changes between versions without anybody noticing.
 */
export function permissionArguments(
  permissions: DocumentPermissions,
): readonly string[] {
  const yesNo = (allowed: boolean): string => (allowed ? 'y' : 'n');

  return [
    // Two print bits, and qpdf's `full` and `none` are the only values worth offering: `low`
    // permits a degraded-quality print, which is a 1990s photocopier deterrent that no reader
    // honours usefully today.
    `--print=${permissions.printing ? 'full' : 'none'}`,
    `--extract=${yesNo(permissions.copying)}`,
    `--modify-other=${yesNo(permissions.modifying)}`,
    // Assembly and form filling travel with modification — see the heading for why they are
    // not separate questions.
    `--assemble=${yesNo(permissions.modifying)}`,
    `--form=${yesNo(permissions.modifying)}`,
    `--annotate=${yesNo(permissions.annotating)}`,
    // Never restricted, whatever else is. See the heading: this is the bit that stops a screen
    // reader, and it is not a decision this tool offers (UI-07).
    '--accessibility=y',
  ];
}
