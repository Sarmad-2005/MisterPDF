/**
 * The registry and the API agree about the server tier — INV-5, FR-200, FR-601.
 *
 * A server-tier route uploads to the operation named by its own id, and its picker offers
 * the formats its registry entry lists. If the two lists drift, a visitor chooses a file the
 * route offered, waits for it to upload, and is refused by the server — the slowest possible
 * place to find out. So both directions are asserted: every server-tier entry has an
 * operation accepting exactly its formats, and every operation that produces something a
 * visitor wants has a route.
 */

import { TOOL_REGISTRY, WITHHELD_TOOLS } from '@misterpdf/core';
import { describe, expect, it } from 'vitest';

import { OPERATIONS } from './operations.js';

const serverTools = TOOL_REGISTRY.filter((tool) => tool.tier === 'server');

/** Operations with no route, deliberately: `echo` is the pipeline's own test operation. */
const UNROUTED = new Set(['echo']);

describe('server-tier routes and API operations', () => {
  it('has server-tier routes to check', () => {
    expect(serverTools.length).toBeGreaterThan(0);
  });

  it.each(serverTools)('$id has an operation of the same name, accepting exactly its formats', (tool) => {
    const operation = OPERATIONS.get(tool.id);
    expect(operation, tool.id).toBeDefined();
    expect([...(operation?.accepts ?? [])].sort()).toEqual([...tool.acceptedFormats].sort());
  });

  it('routes every operation a visitor would use', () => {
    const routed = new Set(serverTools.map((tool) => tool.id as string));
    const unrouted = [...OPERATIONS.keys()].filter((id) => !routed.has(id) && !UNROUTED.has(id));
    expect(unrouted).toEqual([]);
  });

  it.each(WITHHELD_TOOLS)('offers no operation for $slug, withheld pending $pendingIssue ($requirement)', ({ slug }) => {
    expect(OPERATIONS.has(slug)).toBe(false);
  });

  it('produces one document per job, as every server-tier entry says', () => {
    for (const tool of serverTools) expect(tool.outputShape, tool.id).toBe('one-document');
  });
});
