#!/usr/bin/env node
/**
 * Configuration gate — INV-4.
 *
 *   All configuration comes from environment variables through one typed config
 *   module. No hardcoded hosts, limits, keys or model names.
 *
 * The lint config enforces the first half: nothing but packages/config reads the
 * environment. This is the second half — the grep check — and it looks for values that
 * should have come from configuration but were written into the source instead.
 *
 * It is a grep, so it is a heuristic. It will not catch a hardcoded limit written as a
 * bare integer, and it is not meant to: it catches the four categories INV-4 names that
 * have a recognisable shape, which is where this goes wrong in practice.
 *
 * Where a literal is genuinely correct — a well-known constant, a spec-mandated value, a
 * fixture in a test — annotate the line:
 *
 *     const PDF_HEADER = '%PDF-'; // config-exempt: format constant, ISO 32000-1
 *
 * The reason is required. An exemption without one fails, because an exemption nobody
 * can evaluate is indistinguishable from one nobody thought about.
 *
 * Usage: node scripts/check-config.mjs [--quiet]
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Only source is checked. Documentation is allowed to contain examples. */
// `.astro` is here because a route shell is source: it reads configuration, builds canonical
// URLs and emits structured data, and it is not covered by ESLint — the boundary rules need
// a parser this project does not install. Leaving it out would mean the one file type that
// writes URLs for a living was the one the hardcoded-host check could not see.
const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.astro',
]);

/** Directories whose source participates. */
const SEARCH_ROOTS = ['apps', 'packages'];

const SKIP_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'build',
  '.next',
  'out',
  'coverage',
  '.git',
]);

/**
 * packages/config is where these values are supposed to live, so it is exempt from the
 * hardcoding checks by definition — it is the module INV-4 is describing.
 */
const EXEMPT_PREFIXES = [path.join('packages', 'config')];

const EXEMPT_PRAGMA = /\/\/\s*config-exempt:\s*\S+|\/\*\s*config-exempt:\s*\S+/;
const BARE_PRAGMA = /config-exempt\b/;

/**
 * @typedef {object} Check
 * @property {string} id
 * @property {RegExp} pattern
 * @property {string} message
 */

/** @type {Check[]} */
const CHECKS = [
  {
    id: 'hardcoded-host',
    pattern: /['"`]\s*(?:https?:\/\/|wss?:\/\/)(?!\s*['"`$])/i,
    message: 'hardcoded host or URL — read the origin from the config module',
  },
  {
    id: 'hardcoded-connection-string',
    pattern: /['"`](?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|kafka):\/\//i,
    message: 'hardcoded connection string — read it from the config module',
  },
  {
    id: 'hardcoded-ip-host',
    pattern: /['"`](?:\d{1,3}\.){3}\d{1,3}(?::\d+)?['"`]/,
    message: 'hardcoded address — read the host from the config module',
  },
  {
    id: 'hardcoded-model-name',
    // Hyphens are part of the name, not a boundary: `claude-opus-5` has two of them.
    pattern:
      /['"`](?:claude-[\w.-]+|gpt-[\w.-]+|o\d-(?:mini|preview)[\w.-]*|gemini-[\w.-]+|llama-?\d[\w.-]*|mistral-[\w.-]+)['"`]/i,
    message:
      'hardcoded model name — FR-309 requires model selection per operation without redeployment',
  },
  {
    id: 'hardcoded-credential',
    pattern:
      /['"`](?:sk-[A-Za-z0-9_-]{12,}|sk_live_[A-Za-z0-9]{8,}|pk_live_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})['"`]/,
    message: 'credential literal in source — this belongs in the environment, and should be rotated',
  },
  {
    id: 'assigned-secret',
    pattern:
      /\b(?:api_?key|apikey|secret|password|passwd|token|private_?key|webhook_?secret|session_?secret)\b\s*[:=]\s*['"`][^'"`\s]{8,}['"`]/i,
    message: 'secret assigned from a literal — read it from the config module',
  },
];

/**
 * Walk a directory tree and yield source files.
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function collectSourceFiles(dir) {
  /** @type {string[]} */
  const found = [];
  /** @type {string[]} */
  const queue = [dir];

  while (queue.length > 0) {
    const current = /** @type {string} */ (queue.pop());
    /** @type {import('node:fs').Dirent[]} */
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRECTORIES.has(entry.name)) continue;
        queue.push(entryPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue;
      found.push(entryPath);
    }
  }

  return found;
}

/**
 * Strip trailing comments, so that a URL cited in a comment or a requirement reference
 * does not read as a hardcoded host.
 *
 * This has to track string state rather than search for `//`, because `https://` contains
 * the comment marker. Cutting on the first `//` silently truncates the line before the
 * literal and every host, connection string and model name escapes the check.
 *
 * @param {string} line
 * @returns {string}
 */
function withoutComments(line) {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('#')) return '';

  /** @type {string | null} */
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === undefined) break;

    if (quote !== null) {
      if (char === '\\') {
        i += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }

    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }

    const next = line[i + 1];
    if (char === '/' && (next === '/' || next === '*')) return line.slice(0, i);
  }

  return line;
}

/**
 * @typedef {object} Finding
 * @property {string} file
 * @property {number} line
 * @property {string} checkId
 * @property {string} message
 * @property {string} text
 */

async function main() {
  const quiet = process.argv.slice(2).includes('--quiet');

  /** @type {string[]} */
  const files = [];
  for (const searchRoot of SEARCH_ROOTS) {
    files.push(...(await collectSourceFiles(path.join(ROOT, searchRoot))));
  }

  /** @type {Finding[]} */
  const findings = [];
  /** @type {Finding[]} */
  const badPragmas = [];
  let exempted = 0;

  for (const file of files.sort()) {
    const relative = path.relative(ROOT, file);
    if (EXEMPT_PREFIXES.some((prefix) => relative.startsWith(prefix))) continue;

    /** @type {string} */
    let contents;
    try {
      contents = await readFile(file, 'utf8');
    } catch {
      continue;
    }

    const lines = contents.split('\n');
    for (const [index, rawLine] of lines.entries()) {
      const lineNumber = index + 1;

      // An exemption has to say why.
      if (BARE_PRAGMA.test(rawLine) && !EXEMPT_PRAGMA.test(rawLine)) {
        badPragmas.push({
          file: relative,
          line: lineNumber,
          checkId: 'exemption-without-reason',
          message: 'config-exempt needs a reason: `// config-exempt: <why this literal is correct>`',
          text: rawLine.trim(),
        });
        continue;
      }
      if (EXEMPT_PRAGMA.test(rawLine)) {
        exempted += 1;
        continue;
      }

      const line = withoutComments(rawLine);
      if (line.trim() === '') continue;

      for (const check of CHECKS) {
        if (check.pattern.test(line)) {
          findings.push({
            file: relative,
            line: lineNumber,
            checkId: check.id,
            message: check.message,
            text: rawLine.trim(),
          });
        }
      }
    }
  }

  const problems = [...badPragmas, ...findings];

  if (problems.length === 0) {
    if (!quiet) {
      const note = exempted > 0 ? `, ${exempted} line${exempted === 1 ? '' : 's'} exempted` : '';
      console.log(
        `Config gate: ${files.length} source file${files.length === 1 ? '' : 's'} checked${note}. No hardcoded configuration.`,
      );
    }
    return;
  }

  console.error(
    `Config gate FAILED: ${problems.length} hardcoded value${problems.length === 1 ? '' : 's'} (INV-4).\n`,
  );
  for (const problem of problems) {
    console.error(`  ${problem.file}:${problem.line}  [${problem.checkId}] ${problem.message}`);
    console.error(`    ${problem.text}`);
  }
  console.error(
    '\nAll configuration comes from environment variables through @misterpdf/config.\n' +
      'Add the variable to .env.example, read it there, and import the typed value.\n' +
      'If the literal is genuinely correct, annotate the line with a reason:\n' +
      '  // config-exempt: <why>',
  );

  process.exitCode = 1;
}

await main();
