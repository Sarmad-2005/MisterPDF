/**
 * The sitemap — INV-5, FR-500, DC-03.
 *
 * Generated from the registry, which is the point: a tool that exists is a tool that is
 * listed, with no second place to remember. The front page, every tool route, and the
 * pages in `site-pages.ts`.
 */

import type { APIRoute } from 'astro';
import { config } from '@misterpdf/config';
import { TOOL_REGISTRY } from '@misterpdf/core';

import { HANDLING_PATH } from '../site-pages.js';

export const prerender = true;

export const GET: APIRoute = () => {
  const origin = config.web.publicOrigin;
  const paths = ['/', ...TOOL_REGISTRY.map((tool) => tool.path), HANDLING_PATH];

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', // config-exempt: sitemap schema identifier, not an endpoint
    ...paths.map((path) => `  <url><loc>${origin}${path}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');

  return new Response(body, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' }, // config-exempt: IANA media type
  });
};
