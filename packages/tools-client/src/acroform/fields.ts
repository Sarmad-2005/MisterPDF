/**
 * What a document's interactive form contains — FR-119, FR-118.
 *
 * The shared piece of Batch E. It enumerates an AcroForm's fields with their kind, where each of
 * their widgets sits, what they currently hold and what constrains them, as plain data: the
 * inventory crosses a `postMessage` boundary to the island, which renders an input per field, and
 * it has to survive a structured clone. FR-119 drives it directly. FR-118 uses its signature
 * fields and their positions, so a person can sign into the box the document already has.
 *
 * ## What it reads, and from where
 *
 * pdf-lib's `PDFForm` for the values and constraints, because it already knows ISO 32000-1's
 * field flags and inheritance rules (12.7.3.1: a flag set on a parent applies to its kids), and a
 * second implementation of those rules would disagree with the one that writes the values back.
 * The page and position of each widget are this module's, because pdf-lib keeps its page lookup
 * private and throws where a widget has no page; an orphaned widget here is left out of the
 * positions rather than failing the whole read.
 *
 * ## Why it never calls `getForm()` on a document without a form
 *
 * Because `getForm()` *creates* an `/AcroForm` when there is none, which would make a read change
 * the document it is reading. The catalogue is checked first — the same reason, and the same
 * check, as Flatten's.
 *
 * ## The technology, rather than a yes or no
 *
 * An XFA form (ISO 32000-1 12.7.8) is a different technology that happens to travel inside a
 * PDF, and a document can carry it in three arrangements. With no AcroForm fields at all it is a
 * pure XFA form, and there is nothing here pdf-lib can fill. With AcroForm fields beside it, it is
 * a hybrid: the fields are real and fillable, but a reader that prefers XFA will show the XFA
 * data instead of them. Those two need different answers from FR-119, so the inventory says
 * which one this is rather than reporting a boolean that cannot tell them apart.
 *
 * ## INV-6
 *
 * Field names, labels and values are the document's content. They go to the island, which runs
 * on the same device, and nowhere else: none of them may appear in an error, and nothing here
 * constructs one from them.
 */

import {
  PDFAcroTerminal,
  PDFCheckBox,
  PDFDict,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFString,
  PDFTextField,
  type PDFDocument,
  type PDFField,
  type PDFPage,
} from 'pdf-lib';
import type { FractionalBox, PageBox } from '@misterpdf/core';

import { fractionsOf, normalisedBox } from './geometry.js';

/** Every kind of field the reader reports. */
export const FORM_FIELD_KINDS = [
  'text',
  'checkbox',
  'radio',
  'dropdown',
  'listbox',
  'signature',
  'button',
] as const;

export type FormFieldKind = (typeof FORM_FIELD_KINDS)[number];

/**
 * The kinds FR-119 fills: the five the requirement names.
 *
 * A signature field takes a signature rather than a value, which is FR-118's business; a push
 * button holds nothing at all.
 */
export const FILLABLE_FIELD_KINDS = ['text', 'checkbox', 'radio', 'dropdown', 'listbox'] as const;

export type FillableFieldKind = (typeof FILLABLE_FIELD_KINDS)[number];

/** Whether a field is one FR-119 fills. */
export function isFillableKind(kind: FormFieldKind): kind is FillableFieldKind {
  return (FILLABLE_FIELD_KINDS as readonly FormFieldKind[]).includes(kind);
}

/** One place a field appears. A radio group has one per button; most fields have one. */
export interface FieldWidget {
  /** Zero-based, as every page index in the system is. */
  readonly pageIndex: number;
  /** Fractions of the page's crop box, origin at the lower left. See `geometry.ts`. */
  readonly box: FractionalBox;
}

/** What every field carries, whatever its kind. */
interface FieldCommon {
  /**
   * The fully qualified name (ISO 32000-1 12.7.3.2), which is what a value is written back by.
   * Unique within the form, which is why it is the key rather than an index that would shift if
   * the document's field order did.
   */
  readonly name: string;
  /**
   * What to call the field to a person: its `/TU`, the alternate name the form's author wrote for
   * exactly this purpose, or its name where there is none.
   */
  readonly label: string;
  readonly readOnly: boolean;
  readonly required: boolean;
  readonly widgets: readonly FieldWidget[];
}

/** One field, with what its kind needs said about it. */
export type FormField =
  | (FieldCommon & {
      readonly kind: 'text';
      readonly value: string;
      readonly multiline: boolean;
      /** The `/MaxLen`, or `null` for none. */
      readonly maxLength: number | null;
      /** Rendered masked by a reader. Still plain text in the file, which the route says. */
      readonly password: boolean;
    })
  | (FieldCommon & { readonly kind: 'checkbox'; readonly checked: boolean })
  | (FieldCommon & {
      readonly kind: 'radio';
      /** The distinct export values, in widget order. */
      readonly options: readonly string[];
      readonly selected: string | null;
    })
  | (FieldCommon & {
      readonly kind: 'dropdown';
      readonly options: readonly string[];
      readonly selected: readonly string[];
      /** A combo box the person may type into, rather than only choose from. */
      readonly editable: boolean;
      readonly multiSelect: boolean;
    })
  | (FieldCommon & {
      readonly kind: 'listbox';
      readonly options: readonly string[];
      readonly selected: readonly string[];
      readonly multiSelect: boolean;
    })
  | (FieldCommon & {
      readonly kind: 'signature';
      /** Whether it already holds a digital signature (`/V`). FR-118 does not add one. */
      readonly signed: boolean;
    })
  | (FieldCommon & { readonly kind: 'button' });

/**
 * Which form technology the document uses — see the module heading.
 *
 * `none` is a document with no `/AcroForm` and no XFA: an ordinary PDF.
 */
export type FormTechnology = 'none' | 'acroform' | 'hybrid' | 'xfa';

/** Everything the reader found. */
export interface FormInventory {
  readonly technology: FormTechnology;
  readonly pageCount: number;
  readonly fields: readonly FormField[];
}

/** `/AcroForm`, the catalogue entry that says there is a form at all. */
const ACRO_FORM = PDFName.of('AcroForm');
/** `/TU`, the alternate field name, ISO 32000-1 table 220. */
const ALTERNATE_NAME = PDFName.of('TU');
/** `/V`, a field's value; on a signature field, the signature dictionary. */
const VALUE = PDFName.of('V');

/** The alternate name a form's author gave a field, or its name where there is none. */
function labelOf(field: PDFField, name: string): string {
  const alternate = field.acroField.dict.lookup(ALTERNATE_NAME);
  if (alternate instanceof PDFString || alternate instanceof PDFHexString) {
    const text = alternate.decodeText().trim();
    if (text.length > 0) return text;
  }
  return name;
}

/** One widget located: the page it is on, and its rectangle there in points. */
export interface WidgetPlace {
  /** Zero-based. */
  readonly pageIndex: number;
  /** In PDF user space, corners normalised. */
  readonly rect: PageBox;
}

/**
 * Where each of a terminal field's widgets is, by page, in points.
 *
 * `/P` first, which is where the widget says it lives; the page's `/Annots` where it says
 * nothing, which ISO 32000-1 permits (12.5.2: `/P` is optional). A widget on no page is a widget
 * nobody can see, and it is left out rather than failing the read.
 *
 * Over pdf-lib's low-level `PDFAcroTerminal` rather than its `PDFField`, so Sign can locate a
 * signature field without calling `getForm()` — which would delete an XFA packet the document is
 * relying on (see `hasXfa`). Exported for that caller; the read below is the other.
 */
export function placesOf(
  field: PDFAcroTerminal,
  document: PDFDocument,
  pages: readonly PDFPage[],
): readonly WidgetPlace[] {
  const found: WidgetPlace[] = [];
  for (const widget of field.getWidgets()) {
    const claimed = widget.P();
    let pageIndex = claimed === undefined ? -1 : pages.findIndex((page) => page.ref === claimed);
    if (pageIndex < 0) {
      const ref = document.context.getObjectRef(widget.dict);
      const page = ref === undefined ? undefined : document.findPageForAnnotationRef(ref);
      pageIndex = page === undefined ? -1 : pages.indexOf(page);
    }
    if (pages[pageIndex] === undefined) continue;
    found.push({ pageIndex, rect: normalisedBox(widget.getRectangle()) });
  }
  return found;
}

/** The same places, as fractions of each page's crop box: what the island draws from. */
function widgetsOf(
  field: PDFField,
  document: PDFDocument,
  pages: readonly PDFPage[],
): readonly FieldWidget[] {
  return placesOf(field.acroField, document, pages).flatMap(({ pageIndex, rect }) => {
    const page = pages[pageIndex];
    return page === undefined ? [] : [{ pageIndex, box: fractionsOf(page.getCropBox(), rect) }];
  });
}

/** Distinct values, first occurrence kept: two buttons of one group may share an export value. */
function distinct(values: readonly string[]): readonly string[] {
  return [...new Set(values)];
}

/** One field, read. */
function fieldOf(field: PDFField, document: PDFDocument, pages: readonly PDFPage[]): FormField {
  const name = field.getName();
  const common: FieldCommon = {
    name,
    label: labelOf(field, name),
    readOnly: field.isReadOnly(),
    required: field.isRequired(),
    widgets: widgetsOf(field, document, pages),
  };

  if (field instanceof PDFTextField) {
    return {
      ...common,
      kind: 'text',
      value: field.getText() ?? '',
      multiline: field.isMultiline(),
      maxLength: field.getMaxLength() ?? null,
      password: field.isPassword(),
    };
  }
  if (field instanceof PDFCheckBox) {
    return { ...common, kind: 'checkbox', checked: field.isChecked() };
  }
  if (field instanceof PDFRadioGroup) {
    return {
      ...common,
      kind: 'radio',
      options: distinct(field.getOptions()),
      selected: field.getSelected() ?? null,
    };
  }
  if (field instanceof PDFDropdown) {
    return {
      ...common,
      kind: 'dropdown',
      options: field.getOptions(),
      selected: field.getSelected(),
      editable: field.isEditable(),
      multiSelect: field.isMultiselect(),
    };
  }
  if (field instanceof PDFOptionList) {
    return {
      ...common,
      kind: 'listbox',
      options: field.getOptions(),
      selected: field.getSelected(),
      multiSelect: field.isMultiselect(),
    };
  }
  if (field instanceof PDFSignature) {
    return { ...common, kind: 'signature', signed: field.acroField.dict.has(VALUE) };
  }
  // `PDFButton`, and anything pdf-lib could not place in a class: either way, nothing to fill.
  return { ...common, kind: 'button' };
}

/** `/XFA`, inside the `/AcroForm` dictionary: ISO 32000-1 table 218. */
const XFA = PDFName.of('XFA');

/** Whether the document has an `/AcroForm` at all, asked without creating one. */
export function hasAcroForm(document: PDFDocument): boolean {
  return document.catalog.has(ACRO_FORM);
}

/**
 * Whether the document carries XFA, asked of the catalogue directly.
 *
 * Not `form.hasXFA()`, because there is no form to ask by then: pdf-lib's `getForm()` *deletes*
 * the XFA packet as a side effect of being called (`PDFDocument.getForm`, with a console
 * warning), so by the time a `PDFForm` exists the answer is always no. A read that asked it would
 * report every XFA form as an ordinary AcroForm, which is the silent failure FR-119's XFA test
 * exists to catch — it caught this one.
 */
export function hasXfa(document: PDFDocument): boolean {
  const acroForm = document.catalog.lookup(ACRO_FORM);
  return acroForm instanceof PDFDict && acroForm.has(XFA);
}

/**
 * Which form technology the document uses, decided without `getForm()`.
 *
 * Counts terminal fields — the ones that hold a value or a signature — through pdf-lib's
 * low-level `PDFAcroForm`, which has no side effects, so a caller that must leave the form alone
 * (Sign) can ask. `readFormFields` asks the same question the same way, so the two cannot
 * classify one document differently.
 */
export function technologyOf(document: PDFDocument): FormTechnology {
  const acroForm = document.catalog.getAcroForm();
  if (acroForm === undefined) return 'none';
  const terminals = acroForm.getAllFields().filter(([field]) => field instanceof PDFAcroTerminal);
  if (!hasXfa(document)) return 'acroform';
  return terminals.length === 0 ? 'xfa' : 'hybrid';
}

/**
 * Everything the document's form contains.
 *
 * Throws whatever pdf-lib throws while walking a damaged field tree; the callers classify it,
 * because they know which phase they are in.
 */
export function readFormFields(document: PDFDocument): FormInventory {
  const pages = document.getPages();
  const pageCount = pages.length;

  if (!hasAcroForm(document)) {
    return { technology: 'none', pageCount, fields: [] };
  }

  // Before `getForm()`, which removes an XFA packet — see `hasXfa`.
  const technology = technologyOf(document);
  const fields = document
    .getForm()
    .getFields()
    .map((field) => fieldOf(field, document, pages));

  return { technology, pageCount, fields };
}
