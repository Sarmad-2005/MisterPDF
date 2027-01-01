/**
 * What device intake says, from what the route accepts — UI-02, UI-10, INV-5.
 *
 * Intake used to say "Add your PDF files" and "PDF files only" on every route, including the
 * four whose registry entries take pictures: JPG to PDF and Scan to PDF take nothing else, and
 * Add Watermark and Sign PDF take a PDF plus the picture to place on it. A visitor with a
 * folder of photos was told their photos were the wrong kind of file before they had tried.
 *
 * The words follow the registry entry's `acceptedFormats`, so a route says what it takes
 * without naming itself, and a tool added with new formats is told the truth by default:
 *
 *   - PDF only keeps the original wording, which is most of the product.
 *   - No PDF at all is pictures.
 *   - PDF beside anything else is a PDF, with a picture offered rather than asked for: on both
 *     of today's routes the picture is optional — a text watermark, a drawn signature.
 *
 * Each is singular where the route takes one document (`maximumDocuments: 1`), which is
 * most of them: "Add your PDF files" over a picker that takes one is an instruction the route
 * then refuses. A route that takes two, such as Compare PDF, keeps the plural.
 *
 * Anything other than PDF only lists its formats from the catalogue rather than summarising
 * them, because "JPEG image or PNG image" is the answer to the question the line exists for.
 */

import {
  formatList,
  type FormatId,
  type MaximumDocuments,
  type StringCatalogue,
  type StringId,
  type StringParams,
} from '@misterpdf/core';

export interface IntakeWords {
  readonly heading: StringId;
  readonly dropPrompt: StringId;
  readonly browse: StringId;
  readonly formats: { readonly id: StringId; readonly params?: StringParams };
}

/** The line listing the formats a route takes, in the catalogue's own names for them. */
export function formatsLine(
  catalogue: StringCatalogue,
  formats: readonly FormatId[],
): IntakeWords['formats'] {
  const names = formats.map((format) => catalogue[`label.format.${format}`]);
  return { id: 'intake.accepted-formats.list', params: { formats: formatList(catalogue, names) } };
}

export function intakeWordsFor(
  catalogue: StringCatalogue,
  formats: readonly FormatId[],
  maximumDocuments: MaximumDocuments,
): IntakeWords {
  const one = maximumDocuments === 1;
  const browse: StringId = one ? 'intake.browse.one' : 'intake.browse';
  const takesPdf = formats.includes('pdf');
  if (takesPdf && formats.every((format) => format === 'pdf')) {
    return {
      heading: one ? 'intake.heading.one' : 'intake.heading',
      dropPrompt: one ? 'intake.drop-prompt.one' : 'intake.drop-prompt',
      browse,
      formats: { id: 'intake.accepted-formats' },
    };
  }
  const listed = formatsLine(catalogue, formats);
  if (!takesPdf) {
    return one
      ? { heading: 'intake.heading.image', dropPrompt: 'intake.drop-prompt.image', browse, formats: listed }
      : { heading: 'intake.heading.images', dropPrompt: 'intake.drop-prompt.images', browse, formats: listed };
  }
  return one
    ? { heading: 'intake.heading.file', dropPrompt: 'intake.drop-prompt.file', browse, formats: listed }
    : { heading: 'intake.heading.mixed', dropPrompt: 'intake.drop-prompt.mixed', browse, formats: listed };
}
