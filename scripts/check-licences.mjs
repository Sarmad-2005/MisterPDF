#!/usr/bin/env node
/**
 * Licence gate — CON-03, DC-05, LIC-03, LIC-05.
 *
 * No component under a network-copyleft licence may be incorporated unless a
 * commercial licence has been obtained and recorded. This script is the automatic
 * verification LIC-05 asks for: it walks the whole installed dependency tree,
 * transitive dependencies included, and exits non-zero on AGPL, GPL, SSPL or any
 * licence it does not recognise.
 *
 * Unrecognised is treated as a failure, not a warning. A dependency whose licence
 * we cannot read is a dependency whose obligations we cannot honour, and the cost of
 * being wrong here is the obligation to publish our own source.
 *
 * It reads the installed tree rather than the lockfile, because the lockfile records
 * versions and the tree records what the licence actually says.
 *
 * Usage:
 *   node scripts/check-licences.mjs [--json] [--register <path>] [--quiet]
 *
 * Approved exceptions — a commercial licence purchased for an otherwise excluded
 * component — are recorded in scripts/licence-exceptions.json. That file is the
 * register LIC-01 requires; an entry there is a claim that paperwork exists.
 */

import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXCEPTIONS_FILE = path.join(ROOT, 'scripts', 'licence-exceptions.json');

/**
 * Licence families that may not be incorporated. Matched against each SPDX
 * identifier in an expression, case-insensitively, after normalisation.
 *
 * LGPL is deliberately absent: it is weak copyleft and a different question from
 * the ones CON-03 forbids. It lands in `unrecognised` below unless explicitly
 * allowed, which is the correct outcome — someone has to look at it.
 */
const FORBIDDEN = [
  { pattern: /^AGPL(-|$)/, family: 'AGPL', reason: 'network copyleft (CON-03, LIC-03)' },
  { pattern: /^GPL(-|$)/, family: 'GPL', reason: 'copyleft (CON-03, LIC-03)' },
  { pattern: /^SSPL(-|$)/, family: 'SSPL', reason: 'network copyleft (CON-03, LIC-03)' },
  { pattern: /^OSL(-|$)/, family: 'OSL', reason: 'network copyleft (CON-03, LIC-03)' },
  { pattern: /^CPAL(-|$)/, family: 'CPAL', reason: 'network copyleft (CON-03, LIC-03)' },
  { pattern: /^EUPL(-|$)/, family: 'EUPL', reason: 'network copyleft (CON-03, LIC-03)' },
  { pattern: /^(RPL|RPSL)(-|$)/, family: 'RPL', reason: 'network copyleft (CON-03, LIC-03)' },
  { pattern: /^BUSL(-|$)/, family: 'BUSL', reason: 'source-available, not open source' },
  { pattern: /^(ELASTIC|ELASTIC-2\.0)$/, family: 'Elastic', reason: 'source-available, not open source' },
];

/**
 * Licences cleared for use under LIC-02. Permissive, attribution at most.
 * Anything outside this list and outside FORBIDDEN is unrecognised and fails.
 */
const PERMITTED = new Set(
  [
    '0BSD',
    'AFL-2.1',
    'AFL-3.0',
    'APACHE-2.0',
    'ARTISTIC-2.0',
    'BLUEOAK-1.0.0',
    'BSD',
    'BSD-2-CLAUSE',
    'BSD-2-CLAUSE-VIEWS',
    'BSD-3-CLAUSE',
    'BSD-3-CLAUSE-CLEAR',
    'BSL-1.0',
    'CC-BY-3.0',
    'CC-BY-4.0',
    'CC0-1.0',
    'ISC',
    'MIT',
    'MIT-0',
    'MPL-2.0',
    'PYTHON-2.0',
    'UNICODE-DFS-2015',
    'UNICODE-DFS-2016',
    'UNICODE-3.0',
    'UNLICENSE',
    'W3C',
    'WTFPL',
    'ZLIB',
    'ZPL-2.1',
  ].map((id) => id.toUpperCase()),
);

/** Tokens that mean "we were told nothing useful". */
const UNKNOWN_TOKENS = new Set(['', 'UNKNOWN', 'UNLICENSED', 'NONE', 'NOASSERTION', 'CUSTOM']);

/**
 * @typedef {object} Component
 * @property {string} name
 * @property {string} version
 * @property {string} licence Raw licence expression as declared.
 * @property {string} dir Directory the manifest was read from.
 */

/**
 * @typedef {object} Verdict
 * @property {'permitted'|'forbidden'|'unrecognised'|'excepted'} status
 * @property {string} detail
 */

/** @param {string} raw */
function normaliseToken(raw) {
  return raw
    .trim()
    .replace(/^\(+|\)+$/g, '')
    .replace(/\s+WITH\s+.*$/i, '')
    .replace(/\+$/, '')
    .trim()
    .toUpperCase();
}

/**
 * Pull the licence expression out of a manifest, handling the legacy shapes npm
 * still carries: `license` as a string, `license` as an object, `licenses` as an array.
 * @param {Record<string, unknown>} manifest
 * @returns {string}
 */
function readLicenceExpression(manifest) {
  const single = manifest['license'] ?? manifest['licence'];
  if (typeof single === 'string') return single;
  if (single && typeof single === 'object') {
    const type = /** @type {Record<string, unknown>} */ (single)['type'];
    if (typeof type === 'string') return type;
  }
  const many = manifest['licenses'];
  if (Array.isArray(many)) {
    /** @type {string[]} */
    const types = [];
    for (const entry of many) {
      if (typeof entry === 'string') types.push(entry);
      else if (entry && typeof entry === 'object') {
        const type = /** @type {Record<string, unknown>} */ (entry)['type'];
        if (typeof type === 'string') types.push(type);
      }
    }
    if (types.length > 0) return types.join(' OR ');
  }
  return '';
}

/**
 * Classify one SPDX identifier.
 * @param {string} token
 * @returns {Verdict}
 */
function classifyToken(token) {
  const id = normaliseToken(token);
  if (UNKNOWN_TOKENS.has(id) || id.startsWith('SEE LICENSE') || id.startsWith('SEE LICENCE')) {
    return { status: 'unrecognised', detail: 'no licence declared' };
  }
  for (const { pattern, family, reason } of FORBIDDEN) {
    if (pattern.test(id)) return { status: 'forbidden', detail: `${family}: ${reason}` };
  }
  if (PERMITTED.has(id)) return { status: 'permitted', detail: id };
  return { status: 'unrecognised', detail: `unrecognised licence "${token.trim()}"` };
}

/**
 * Classify a whole SPDX expression.
 *
 * `OR` means the licensor offers a choice, so one permitted branch is enough and we
 * take it. `AND` means every term binds, so one forbidden term condemns the whole.
 *
 * @param {string} expression
 * @returns {Verdict}
 */
function classifyExpression(expression) {
  const raw = expression.trim();
  if (raw === '') return { status: 'unrecognised', detail: 'no licence declared' };

  const disjuncts = raw.split(/\s+OR\s+/i);
  if (disjuncts.length > 1) {
    /** @type {Verdict[]} */
    const verdicts = disjuncts.map((d) => classifyExpression(d));
    const permitted = verdicts.find((v) => v.status === 'permitted');
    if (permitted) return permitted;
    const forbidden = verdicts.find((v) => v.status === 'forbidden');
    return forbidden ?? { status: 'unrecognised', detail: `unrecognised licence "${raw}"` };
  }

  const conjuncts = raw.split(/\s+AND\s+/i);
  if (conjuncts.length > 1) {
    /** @type {Verdict[]} */
    const verdicts = conjuncts.map((c) => classifyExpression(c));
    const forbidden = verdicts.find((v) => v.status === 'forbidden');
    if (forbidden) return forbidden;
    const unrecognised = verdicts.find((v) => v.status === 'unrecognised');
    if (unrecognised) return unrecognised;
    return { status: 'permitted', detail: raw };
  }

  return classifyToken(raw);
}

/**
 * Read and parse a JSON file, returning null when it is absent or malformed.
 * @param {string} file
 * @returns {Promise<Record<string, unknown> | null>}
 */
async function readJson(file) {
  try {
    const text = await readFile(file, 'utf8');
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Walk every node_modules tree reachable from the workspace and collect one entry
 * per distinct name@version. Handles the pnpm store layout (node_modules/.pnpm),
 * the hoisted layout, nested node_modules, and symlinks, which it resolves to real
 * paths so that a package reachable by several routes is counted once.
 *
 * @param {string[]} roots Directories that may contain a node_modules.
 * @returns {Promise<Map<string, Component>>}
 */
async function collectComponents(roots) {
  /** @type {Map<string, Component>} */
  const components = new Map();
  /** @type {Set<string>} */
  const visitedDirs = new Set();
  /** @type {string[]} */
  const queue = [];

  for (const root of roots) {
    const modules = path.join(root, 'node_modules');
    if (existsSync(modules)) queue.push(modules);
  }

  while (queue.length > 0) {
    const modulesDir = /** @type {string} */ (queue.pop());
    let resolved;
    try {
      resolved = await realpath(modulesDir);
    } catch {
      continue;
    }
    if (visitedDirs.has(resolved)) continue;
    visitedDirs.add(resolved);

    /** @type {import('node:fs').Dirent[]} */
    let entries;
    try {
      entries = await readdir(resolved, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const entryPath = path.join(resolved, entry.name);

      // The pnpm store: every transitive dependency in the install lives under here,
      // each in its own node_modules. This is what makes the walk complete.
      if (entry.name === '.pnpm') {
        /** @type {import('node:fs').Dirent[]} */
        let storeEntries;
        try {
          storeEntries = await readdir(entryPath, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const storeEntry of storeEntries) {
          const nested = path.join(entryPath, storeEntry.name, 'node_modules');
          if (existsSync(nested)) queue.push(nested);
        }
        continue;
      }

      if (entry.name.startsWith('.')) continue;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

      // Scoped packages: one more level before the package directory.
      if (entry.name.startsWith('@')) {
        /** @type {import('node:fs').Dirent[]} */
        let scoped;
        try {
          scoped = await readdir(entryPath, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const scopedEntry of scoped) {
          await visitPackage(path.join(entryPath, scopedEntry.name));
        }
        continue;
      }

      await visitPackage(entryPath);
    }
  }

  /** @param {string} packageDir */
  async function visitPackage(packageDir) {
    const manifest = await readJson(path.join(packageDir, 'package.json'));
    if (manifest) {
      const name = typeof manifest['name'] === 'string' ? manifest['name'] : null;
      const version = typeof manifest['version'] === 'string' ? manifest['version'] : '0.0.0';
      // Our own workspace packages are not third-party components.
      if (name && !name.startsWith('@misterpdf/') && name !== 'misterpdf') {
        const key = `${name}@${version}`;
        if (!components.has(key)) {
          components.set(key, {
            name,
            version,
            licence: readLicenceExpression(manifest),
            dir: path.relative(ROOT, packageDir) || packageDir,
          });
        }
      }
    }
    const nested = path.join(packageDir, 'node_modules');
    if (existsSync(nested)) queue.push(nested);
  }

  return components;
}

/**
 * Approved exceptions, per LIC-03: a component otherwise excluded for which a
 * commercial licence has been obtained and recorded.
 * @returns {Promise<Map<string, {licence: string, reason: string}>>}
 */
async function loadExceptions() {
  /** @type {Map<string, {licence: string, reason: string}>} */
  const exceptions = new Map();
  const file = await readJson(EXCEPTIONS_FILE);
  const approved = file?.['approved'];
  if (!Array.isArray(approved)) return exceptions;
  for (const entry of approved) {
    if (!entry || typeof entry !== 'object') continue;
    const record = /** @type {Record<string, unknown>} */ (entry);
    const name = record['name'];
    if (typeof name !== 'string') continue;
    const version = typeof record['version'] === 'string' ? record['version'] : '*';
    exceptions.set(`${name}@${version}`, {
      licence: typeof record['licence'] === 'string' ? record['licence'] : 'unstated',
      reason: typeof record['reason'] === 'string' ? record['reason'] : 'no reason recorded',
    });
  }
  return exceptions;
}

/**
 * @param {Component} component
 * @param {Map<string, {licence: string, reason: string}>} exceptions
 * @returns {Verdict}
 */
function verdictFor(component, exceptions) {
  const exact = exceptions.get(`${component.name}@${component.version}`);
  const any = exceptions.get(`${component.name}@*`);
  const exception = exact ?? any;
  if (exception) {
    return { status: 'excepted', detail: `approved exception: ${exception.reason}` };
  }
  return classifyExpression(component.licence);
}

/** @returns {{json: boolean, quiet: boolean, register: string | null}} */
function parseArgs() {
  const argv = process.argv.slice(2);
  let register = null;
  const registerIndex = argv.indexOf('--register');
  if (registerIndex !== -1) {
    const value = argv[registerIndex + 1];
    register = value === undefined ? path.join(ROOT, 'LICENCES.md') : value;
  }
  return {
    json: argv.includes('--json'),
    quiet: argv.includes('--quiet'),
    register,
  };
}

async function main() {
  const { json, quiet, register } = parseArgs();

  const workspaceRoots = [
    ROOT,
    path.join(ROOT, 'apps', 'web'),
    path.join(ROOT, 'apps', 'api'),
    path.join(ROOT, 'packages', 'core'),
    path.join(ROOT, 'packages', 'config'),
    path.join(ROOT, 'packages', 'engines'),
    path.join(ROOT, 'packages', 'tools-client'),
    path.join(ROOT, 'packages', 'ui'),
  ];

  const [components, exceptions] = await Promise.all([
    collectComponents(workspaceRoots),
    loadExceptions(),
  ]);

  /** @type {{component: Component, verdict: Verdict}[]} */
  const assessed = [...components.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
    .map((component) => ({ component, verdict: verdictFor(component, exceptions) }));

  const forbidden = assessed.filter(({ verdict }) => verdict.status === 'forbidden');
  const unrecognised = assessed.filter(({ verdict }) => verdict.status === 'unrecognised');
  const excepted = assessed.filter(({ verdict }) => verdict.status === 'excepted');
  const failures = [...forbidden, ...unrecognised];

  if (register) {
    const lines = [
      '# Third-party component register',
      '',
      'Generated by `scripts/check-licences.mjs`. Maintained per LIC-01; reviewed before each release.',
      '',
      `Components: ${assessed.length}. Approved exceptions: ${excepted.length}.`,
      '',
      '| Component | Version | Licence | Status |',
      '| --- | --- | --- | --- |',
      ...assessed.map(
        ({ component, verdict }) =>
          `| ${component.name} | ${component.version} | ${component.licence || '—'} | ${verdict.status} |`,
      ),
      '',
    ];
    await writeFile(register, lines.join('\n'), 'utf8');
    if (!quiet) console.log(`Register written to ${path.relative(ROOT, register) || register}`);
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          total: assessed.length,
          forbidden: forbidden.map(({ component, verdict }) => ({ ...component, ...verdict })),
          unrecognised: unrecognised.map(({ component, verdict }) => ({ ...component, ...verdict })),
          excepted: excepted.map(({ component, verdict }) => ({ ...component, ...verdict })),
        },
        null,
        2,
      ),
    );
    process.exitCode = failures.length > 0 ? 1 : 0;
    return;
  }

  if (components.size === 0) {
    console.log('Licence gate: no third-party components installed. Nothing to check.');
    return;
  }

  if (failures.length === 0) {
    const summary = `${assessed.length} component${assessed.length === 1 ? '' : 's'} checked`;
    const note = excepted.length > 0 ? `, ${excepted.length} by approved exception` : '';
    if (!quiet) console.log(`Licence gate: ${summary}${note}. All licences permitted.`);
    return;
  }

  console.error(
    `Licence gate FAILED: ${failures.length} of ${assessed.length} component${
      assessed.length === 1 ? '' : 's'
    } may not be incorporated.\n`,
  );

  if (forbidden.length > 0) {
    console.error('Forbidden licence (CON-03, LIC-03):');
    for (const { component, verdict } of forbidden) {
      console.error(
        `  ${component.name}@${component.version}  ${component.licence || '—'}  — ${verdict.detail}`,
      );
    }
    console.error('');
  }

  if (unrecognised.length > 0) {
    console.error('Unknown or unrecognised licence:');
    for (const { component, verdict } of unrecognised) {
      console.error(
        `  ${component.name}@${component.version}  ${component.licence || '—'}  — ${verdict.detail}`,
      );
    }
    console.error('');
  }

  console.error(
    'Remove the dependency, substitute an alternatively licensed component per LIC-04,\n' +
      'or — if a commercial licence has been obtained — record it in\n' +
      'scripts/licence-exceptions.json with the reason and the approval.',
  );

  process.exitCode = 1;
}

await main();
