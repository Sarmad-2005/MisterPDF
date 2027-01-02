/**
 * `@misterpdf/engines/testing` — helpers for suites in other packages. Never for production.
 */

export { runProgram, startProgram } from './programs.js';
export type { RunningProcess, RunRequest, RunResult } from './programs.js';
export type { StandInOptions, StandInRuntime } from './sandbox.js';
export { TEST_SANDBOX_ENDPOINT, TEST_SANDBOX_IMAGE, usableSandboxRuntime, withStartedHang, writeStandInRuntime } from './sandbox.js';
export { HOST_LAUNCHER } from '../process/host.js';
export type { EngineHost } from './hosts.js';
export { engineHosts, TEST_ENGINES_IMAGE, TEST_LAYOUT_IMAGE } from './hosts.js';
export type { MetadataGraph } from './graph.js';
export { metadataGraph } from './graph.js';
export { DESCRIBING_PARTS, packageParts } from './packages.js';
export type { DocumentReading, RenderedPage, ScanPage } from './scans.js';
export { decodePng, PAGE_PIXELS, readDocument, renderPage, scanPdf, toBilevel } from './scans.js';
export type { TablePage } from './tables.js';
export { tablePdf } from './tables.js';
export type { Damage } from './damage.js';
export { DAMAGE_PAGE_WORDS, DAMAGE_TITLE, damagedPdf } from './damage.js';
