/**
 * The engine register holds to LIC-01 and CON-03, and every adapter documents itself.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { EngineCapability } from '@misterpdf/core';

import { ENGINE_REGISTER } from './register.js';

const CAPABILITIES: readonly EngineCapability[] = ['office-conversion', 'pdf-structure', 'ocr', 'html-render', 'rasterize', 'layout-analysis', 'isolation'];

describe('the engine register', () => {
  const entries = CAPABILITIES.map((capability) => [capability, ENGINE_REGISTER[capability]] as const);

  it.each(entries)('has an engine for %s, describing that capability', (capability, description) => {
    expect(description?.capability).toBe(capability);
  });

  it.each(entries)('%s: a permitted licence, never network copyleft (CON-03)', (_capability, description) => {
    expect(['Apache-2.0', 'MIT', 'BSD-3-Clause', 'MPL-2.0']).toContain(description?.licence);
    expect(description?.licence ?? '').not.toMatch(/GPL|SSPL|AGPL/);
  });

  it.each(entries)('%s: names its program and a version range that can be satisfied', (_capability, description) => {
    expect(description?.binary.length).toBeGreaterThan(0);
    const [major = 0] = description?.versions.minimum ?? [];
    expect(description?.versions.belowMajor ?? 0).toBeGreaterThan(major);
  });

  it.each(entries)('%s: says what a deadline and an unexplained exit become', (_capability, description) => {
    const modes = description?.failureModes ?? [];
    expect(modes.some((mode) => mode.becomes === 'Timeout')).toBe(true);
    expect(modes.some((mode) => mode.becomes === 'EngineFailure')).toBe(true);
    for (const mode of modes) expect(mode.symptom).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('names neither of the engines LIC-03 excludes', () => {
    const programs = entries.map(([, description]) => description?.binary.toLowerCase() ?? '');
    for (const excluded of ['gs', 'ghostscript', 'mutool', 'mupdf']) expect(programs).not.toContain(excluded);
  });
});

describe('every real adapter documents itself in code', () => {
  const root = path.dirname(fileURLToPath(import.meta.url));
  const adapters = [
    'chromium/chromium.ts',
    'libreoffice/libreoffice.ts',
    'pdfium/pdfium.ts',
    'docling/docling.ts',
    'qpdf/qpdf.ts',
    'sandbox/container.ts',
    'tesseract/tesseract.ts',
  ];

  it('covers every adapter directory', () => {
    const directories = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      // Not adapters: contracts, process plumbing, byte-level readers and writers of formats
      // (`office` rewrites a package an adapter produced), fakes and test helpers.
      .filter((name) => !['capabilities', 'process', 'inspection', 'images', 'office', 'fakes', 'testing'].includes(name));
    expect(directories.sort()).toEqual(adapters.map((adapter) => adapter.split('/')[0]).sort());
  });

  it.each(adapters)('%s states its binary, versions, licence and failure modes', (adapter) => {
    const source = readFileSync(path.join(root, adapter), 'utf8');
    for (const heading of ['## The binary', '## Known failure modes']) expect(source).toContain(heading);
    expect(source).toMatch(/Written against\s+(\*\s+)?\*\*/);
  });
});
