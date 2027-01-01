/**
 * Recognising text in a picture of a page — FR-208, and the AI tier's input for scans.
 *
 * Takes one page image and returns the text with its layout: paragraphs, lines and words,
 * each with where it sits on the page and how sure the engine was. Turning a scanned PDF
 * into page images is rasterisation, a separate capability, and writing the recognised
 * words back as an invisible text layer is the OCR tool's job — neither is here, so an
 * engine that only reads pictures can serve this interface.
 *
 * Positions are `FractionalBox`es from `packages/core`, origin lower-left, the same frame
 * the client text extractor and FR-122 Redact use. A recognised word can be laid onto its
 * PDF page by `boxWithin` with no conversion, whatever resolution it was scanned at.
 */

import { createError, type FractionalBox, type ToolError } from '@misterpdf/core';

import { imageFormatOf, type ImageSignature } from '../inspection/images.js';

import type { Engine, EngineCall, EngineOutcome } from './engine.js';

/** Languages the engine is asked to read. FR-208 requires English and Urdu at minimum. */
export type RecognitionLanguage = 'english' | 'urdu';

/** Every language an OCR engine may be configured with (FR-208: English and Urdu at minimum). */
export const RECOGNITION_LANGUAGES: readonly RecognitionLanguage[] = Object.freeze(['english', 'urdu']);

/** The picture formats a page image may arrive in. */
export type PageImageFormat = ImageSignature;

export interface RecognitionRequest {
  readonly image: Uint8Array;
  readonly format: PageImageFormat;
  /**
   * Languages present on the page, in order of likelihood. At least one. Naming a
   * language that is not there costs accuracy, so a caller names what it knows.
   */
  readonly languages: readonly RecognitionLanguage[];
  /**
   * The scan's resolution, when known. Page images rendered from a PDF know it exactly;
   * a photograph does not, and the engine estimates.
   */
  readonly dotsPerInch?: number;
}

export interface RecognizedWord {
  readonly text: string;
  readonly box: FractionalBox;
  /** From 0 to 1. A caller deciding whether to trust a word reads this. */
  readonly confidence: number;
}

export interface RecognizedLine {
  readonly text: string;
  readonly box: FractionalBox;
  readonly words: readonly RecognizedWord[];
}

export interface RecognizedParagraph {
  readonly text: string;
  readonly box: FractionalBox;
  readonly lines: readonly RecognizedLine[];
}

export interface Recognition {
  /**
   * Everything recognised, in reading order: words joined by spaces, lines by line
   * breaks, paragraphs by blank lines. Empty when the page carries no text, which is an
   * answer rather than a failure — a blank page scanned is a blank page.
   */
  readonly text: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly paragraphs: readonly RecognizedParagraph[];
}

export interface OcrEngine extends Engine {
  readonly capability: 'ocr';
  /** Languages this engine can read on this host. */
  readonly languages: readonly RecognitionLanguage[];
  recognize(request: RecognitionRequest, call: EngineCall): Promise<EngineOutcome<Recognition>>;
  /**
   * A PDF holding only the recognised text of each picture, invisibly — FR-208.
   *
   * One page per picture, in order, each the size of its picture at its resolution, with the
   * words where the picture shows them and drawn in invisible text (rendering mode 3). Laid
   * over the page the picture came from, it makes the page searchable and selectable without
   * changing how it looks.
   */
  textLayer(request: TextLayerRequest, call: EngineCall): Promise<EngineOutcome<Uint8Array>>;
}

export interface TextLayerPage {
  readonly image: Uint8Array;
  readonly format: PageImageFormat;
  readonly dotsPerInch: number;
}

export interface TextLayerRequest {
  readonly pages: readonly TextLayerPage[];
  readonly languages: readonly RecognitionLanguage[];
}

/** Why a text layer cannot be asked for, before any program runs. */
export function textLayerRefusal(
  request: TextLayerRequest,
  offered: readonly RecognitionLanguage[],
): ToolError | undefined {
  if (request.pages.length === 0) return createError('InvalidInput', { expectation: 'page-selection' });
  for (const page of request.pages) {
    const refusal = recognitionRefusal({ ...page, languages: request.languages }, offered);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** Join recognised pieces into text the way `Recognition.text` promises. */
export function recognitionText(paragraphs: readonly RecognizedParagraph[]): string {
  return paragraphs.map((paragraph) => paragraph.text).join('\n\n');
}

/**
 * Why a request cannot be run, before any engine sees it, or `undefined` if it can.
 *
 * Shared by every implementation, so the fake refuses what the real adapter refuses:
 *
 *   - no languages, or one this engine does not offer: `InvalidInput`. The caller asked for
 *     something the deployment cannot do, and should ask for what `languages` lists.
 *   - a resolution that is not a positive whole number: `InvalidInput`.
 *   - bytes whose signature is not the declared format: `UnsupportedFormat` (SEC-03).
 */
export function recognitionRefusal(
  request: RecognitionRequest,
  offered: readonly RecognitionLanguage[],
): ToolError | undefined {
  if (request.languages.length === 0 || request.languages.some((language) => !offered.includes(language))) {
    return createError('InvalidInput', { expectation: 'text-value' });
  }
  if (request.dotsPerInch !== undefined && !(Number.isInteger(request.dotsPerInch) && request.dotsPerInch > 0)) {
    return createError('InvalidInput', { expectation: 'numeric-value' });
  }
  const detected = imageFormatOf(request.image);
  if (detected !== request.format) {
    return createError('UnsupportedFormat', { detected: detected ?? 'unknown', accepted: ['png', 'jpg'] });
  }
  return undefined;
}
