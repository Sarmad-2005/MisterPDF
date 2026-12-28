/**
 * Tokens in text a user supplies — FR-108, FR-110.
 *
 * FR-110 asks for "configurable text with page-number and date tokens", and FR-108's formats
 * are the same mechanism with a shorter list: "Page 3 of 10" is `Page {n} of {total}` with
 * two of these substituted.
 *
 * ## Why the words come from the caller rather than from here
 *
 * Because they end up inside the user's document. "Page" and "of" are English, and UI-11
 * requires that Urdu can be added without a code change — a tool that assembled
 * `'Page ' + n + ' of ' + total` would have baked one language into every output file, in
 * the one place no translation could ever reach. So the tool is given a template and the
 * interface builds it from the catalogue, which is also what lets a programmatic caller
 * (FR-601) stamp "Seite 3 von 10" without asking anybody's permission.
 *
 * ## Why substitution is literal and one pass
 *
 * A token's replacement is never scanned for further tokens. Nothing in the values can
 * contain a `{`, so it cannot matter today — and it is written down because the day somebody
 * adds a token whose value is user-supplied text, a recursive expander becomes a way to make
 * this loop on `{a}` expanding to `{a}`. One pass over the template, replacing what it finds.
 *
 * An unrecognised token is left exactly as the user typed it. Removing it would silently eat
 * a literal brace somebody wanted; refusing would make `{` an unusable character in a footer.
 *
 * ## Why this is in `packages/core` with the placement vocabulary
 *
 * Three things have to agree about what a token is, and two of them are not tools. The
 * **catalogue** holds the templates — `tool.add-page-numbers.ui.format.page-of-total.template`
 * is `Page {n} of {total}` — because the words end up inside the user's document and a
 * translator has to own them. The **tool** substitutes them. And `catalogue.test.ts` checks
 * that every placeholder in the catalogue is one somebody supplies, which it can only do
 * against a list it can import.
 *
 * Keeping the names in `packages/tools-client` left that test with no way to tell a token from
 * a typo, so it rejected `{n}` as a placeholder nothing provides — which it was right to do.
 * The expander moved here with the names rather than staying behind them, because a `switch`
 * in another package is a `switch` that stops being exhaustive the day a token is added.
 */

/** What a token may stand for. */
export interface TokenValues {
  /** The number this page is being given. */
  readonly n: number;
  /** The highest number in the run, which is what "of" is followed by. */
  readonly total: number;
  /** The date, already formatted by whoever knows what language they are in. */
  readonly date: string;
  /** How many pages the document has, as distinct from how many are being stamped. */
  readonly pages: number;
}

/**
 * The tokens, named so that an interface can offer them and a test can enumerate them.
 *
 * `{n}` rather than `{page}` because `{pages}` is also a token and two tokens one letter
 * apart, one of which is the other's plural, is a footer that reads "Page 10 of 3" on
 * somebody's invoice.
 */
export const TOKEN_NAMES = ['n', 'total', 'date', 'pages'] as const;

/** One token an author may write. */
export type TokenName = (typeof TOKEN_NAMES)[number];

/** Matches `{name}` for exactly the names above, and nothing else. */
const TOKEN_PATTERN = new RegExp(`\\{(${TOKEN_NAMES.join('|')})\\}`, 'g');

/**
 * The template with its tokens replaced.
 *
 * Returns the template unchanged when it holds no tokens, which is the common case for a
 * header: most people type a document title, not a formula.
 */
export function expandTokens(template: string, values: TokenValues): string {
  return template.replace(TOKEN_PATTERN, (_match, name: string) => {
    switch (name as TokenName) {
      case 'n':
        return String(values.n);
      case 'total':
        return String(values.total);
      case 'date':
        return values.date;
      case 'pages':
        return String(values.pages);
    }
  });
}
