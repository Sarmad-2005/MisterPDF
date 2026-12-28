/**
 * robots.txt — INV-5, FR-500, DC-03.
 *
 * Generated rather than dropped in `public/`, for one reason: it names the sitemap, and the
 * sitemap's address is built from the configured origin (INV-4). A static file would hold a
 * hostname, which is the literal `scripts/check-config.mjs` exists to refuse, and would
 * point at the production sitemap from every preview deployment.
 *
 * ## Why it allows everything
 *
 * Because everything here is meant to be found. FR-500 requires each tool route to be
 * statically pre-rendered and indexable without script execution, and discovery is the
 * entire acquisition model for an audience that arrives from a search engine (SRS 2.3).
 * There is nothing private on this origin to exclude: no accounts, no uploads, no job
 * results — the server tier is a separate deployable (`apps/api`) with its own origin, and
 * client tools keep the user's files on their device (FR-100, INV-6).
 *
 * The one thing worth stating plainly is what this file is not: `robots.txt` is a request,
 * not an access control. Anything that genuinely must not be reached is not reachable, and
 * a `Disallow` line is a signpost to it for anyone who ignores the file.
 */

import type { APIRoute } from 'astro';
import { config } from '@misterpdf/config';

export const prerender = true;

export const GET: APIRoute = () => {
  const body = [
    'User-agent: *', // config-exempt: robots.txt directive, not a configurable value
    'Allow: /', // config-exempt: robots.txt directive, not a configurable value
    '',
    `Sitemap: ${config.web.publicOrigin}/sitemap.xml`,
    '',
  ].join('\n');

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }, // config-exempt: IANA media type
  });
};
