/**
 * Converting between PDF and office formats — FR-201 to FR-206.
 *
 * Described in terms of documents and formats. Which program does the converting, which
 * import filter it needs for which direction, and how it is told to run without a screen
 * are the adapter's business and appear nowhere here.
 */

import { createError, type FormatId, type ToolError } from '@misterpdf/core';

import { isEncryptedOfficeFile, isEncryptedPdf } from '../inspection/encryption.js';

import type { DocumentProperties } from './document-properties.js';
import type { Engine, EngineCall, EngineOutcome } from './engine.js';

/** The office formats FR-202, FR-204 and FR-206 accept, and FR-201, FR-203, FR-205 produce. */
export type OfficeFormat = Extract<
  FormatId,
  'docx' | 'doc' | 'odt' | 'rtf' | 'txt' | 'xlsx' | 'xls' | 'ods' | 'csv' | 'pptx' | 'ppt' | 'odp'
>;

/** Every office format, in the order the requirements list them. */
export const OFFICE_FORMATS = [
  'docx',
  'doc',
  'odt',
  'rtf',
  'txt',
  'xlsx',
  'xls',
  'ods',
  'csv',
  'pptx',
  'ppt',
  'odp',
] as const satisfies readonly OfficeFormat[];

/**
 * One direction a converter can take a document in. To or from PDF, and one more: HTML to a
 * Word document, which is the second half of PDF to Word (FR-201). The layout engine reflows
 * the PDF into HTML, because it reads structure and writes no office format, and the
 * converter imports that as a word-processing document, because it writes office formats and
 * reads no structure out of a PDF (OI-04).
 */
export type Conversion =
  | { readonly from: OfficeFormat; readonly to: 'pdf' }
  | { readonly from: 'pdf'; readonly to: OfficeFormat }
  | { readonly from: 'html'; readonly to: 'docx' };

export interface ConversionRequest {
  /** The document, already checked by content inspection to be `conversion.from` (SEC-03). */
  readonly document: Uint8Array;
  readonly conversion: Conversion;
  /**
   * For a conversion to an office format: the original PDF's own title, author, subject, keywords and dates,
   * which the office package's core properties are written from (FR-800). Read from the
   * input by the structure engine, because no conversion engine carries them over. Ignored
   * for a conversion to PDF, whose engine carries the office document's own properties
   * itself.
   */
  readonly properties?: DocumentProperties;
}

export interface DocumentConverter extends Engine {
  readonly capability: 'office-conversion';
  /**
   * The directions this converter handles. A converter need not handle all of them — no
   * single permissively licensed program does — and a caller asks rather than finding out
   * from a failure. A request outside this list fails `UnsupportedFormat`.
   */
  readonly conversions: readonly Conversion[];
  /**
   * The converted document.
   *
   * An office document it returns names no software and carries no date the document did
   * not (FR-801, FR-802). Its core properties are exactly `request.properties`. An engine
   * stamps itself in its own places, so removing the stamp is the adapter's job, done
   * before it returns. A PDF it returns is not cleaned this way: the PDF structure engine's
   * `removeProvenance` does that, and the caller owes that call.
   */
  convert(request: ConversionRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
}

/** Does this converter handle that direction? */
export function supportsConversion(
  converter: Pick<DocumentConverter, 'conversions'>,
  conversion: Conversion,
): boolean {
  return converter.conversions.some(
    (candidate) => candidate.from === conversion.from && candidate.to === conversion.to,
  );
}

/** Office Open XML formats, which Office writes as a compound file when it encrypts them. */
const OPEN_XML: readonly Conversion['from'][] = ['docx', 'xlsx', 'pptx'];

/**
 * Why a conversion cannot be run, before any engine sees it, or `undefined` if it can.
 * Shared by every implementation, so the fake refuses what the real adapter refuses:
 *
 *   - a direction the converter does not offer: `UnsupportedFormat`, naming the formats it
 *     can convert to the requested one;
 *   - an encrypted input: `PasswordRequired`. No headless converter can be handed a
 *     password without a dialog, and the user can remove it with Unlock first.
 */
export function conversionRefusal(
  converter: Pick<DocumentConverter, 'conversions'>,
  request: ConversionRequest,
): ToolError | undefined {
  const { conversion, document } = request;
  if (!supportsConversion(converter, conversion)) {
    const accepted = converter.conversions
      .filter((candidate) => candidate.to === conversion.to)
      .map((candidate) => candidate.from);
    return createError('UnsupportedFormat', { detected: conversion.from, accepted });
  }
  const encrypted =
    conversion.from === 'pdf'
      ? isEncryptedPdf(document)
      : OPEN_XML.includes(conversion.from) && isEncryptedOfficeFile(document);
  return encrypted ? createError('PasswordRequired', {}) : undefined;
}
