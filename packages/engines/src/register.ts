/**
 * Every engine an adapter in this package runs — LIC-01, CON-03, LIC-04.
 *
 * `scripts/check-licences.mjs` reads the licence of everything installed through npm. None
 * of these is: they are programs on the host, started by an adapter, and invisible to that
 * gate. This register is their half of LIC-01, and `register.test.ts` holds it to the rules
 * the npm gate applies — a permitted licence, a version range, a stated failure for a
 * timeout and for an unexplained exit — and to completeness: one entry per capability.
 *
 * Two engines are absent on purpose. Ghostscript and MuPDF are AGPL-3.0 (SRS Appendix C)
 * and are excluded under LIC-03 until OI-01 closes. Nothing in the capabilities here
 * needed either: structure work is qpdf's, conversion LibreOffice's, recognition
 * Tesseract's, HTML rendering Chromium's, drawing a PDF's pages PDFium's and reading a page's layout Docling's. Where an AGPL engine *would* have been the easy
 * path — PDF compression (FR-115) and archival conversion (FR-209) — the capability is not
 * in this package at all, which is the honest state of it rather than an adapter that
 * cannot be used.
 */

import type { EngineCapability } from '@misterpdf/core';

import type { EngineDescription } from './capabilities/engine.js';
import { CHROMIUM_ENGINE } from './chromium/chromium.js';
import { DOCLING_ENGINE } from './docling/docling.js';
import { LIBREOFFICE_ENGINE } from './libreoffice/libreoffice.js';
import { PDFIUM_ENGINE } from './pdfium/pdfium.js';
import { QPDF_ENGINE } from './qpdf/qpdf.js';
import { CONTAINER_ENGINE } from './sandbox/container.js';
import { TESSERACT_ENGINE } from './tesseract/tesseract.js';

/** One real adapter's engine per capability this package serves. */
export const ENGINE_REGISTER: Readonly<Partial<Record<EngineCapability, EngineDescription>>> = Object.freeze({
  'office-conversion': LIBREOFFICE_ENGINE,
  'pdf-structure': QPDF_ENGINE,
  ocr: TESSERACT_ENGINE,
  'html-render': CHROMIUM_ENGINE,
  rasterize: PDFIUM_ENGINE,
  'layout-analysis': DOCLING_ENGINE,
  isolation: CONTAINER_ENGINE,
});
