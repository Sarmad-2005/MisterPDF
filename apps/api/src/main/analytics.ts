/**
 * The operator's analytics commands — FR-700, FR-701, FR-712, FR-714, FR-725, FR-407.
 *
 *   node dist/analytics.js import-ad-revenue < report.jsonl    FR-712: load a network revenue report
 *   node dist/analytics.js tools FROM TO                        FR-700, FR-701: runs and durations per tool
 *   node dist/analytics.js revenue-per-operation FROM TO        FR-712: ad revenue ÷ completed runs, per route
 *   node dist/analytics.js margin-per-account FROM TO           FR-714: revenue − AI cost, per account
 *   node dist/analytics.js breakdown TYPE FROM TO DIM[,DIM…]    any event type by its dimensions
 *   node dist/analytics.js sweep                                FR-725: roll up and purge now
 *   node dist/analytics.js rate-limit [N | default]             DC-09: batches per client a minute
 *   node dist/analytics.js forget-account ACCOUNT               FR-407: delete an account's rows
 *
 * FROM and TO are UTC days, `YYYY-MM-DD`, both included. Reports are JSON on standard output,
 * one object per line, so they go straight into `jq` or a spreadsheet import. Money is in
 * integer micro-units of `ANALYTICS_REPORTING_CURRENCY`.
 *
 * The advertising network's report is the one ledger input with no service of its own to
 * produce it: it is pulled from the network's console or API on the operator's schedule,
 * which is why it arrives here rather than through a route. A report is refused whole if a
 * row cannot be read, so a half-imported day never reads as a day of low revenue.
 */

import { asAccountRef, parseIsoDay, type AdRevenueRecord } from '@misterpdf/core';

import { adRevenueRowOf } from '../services/analytics/import.js';
import { BREAKDOWN_TYPES, type BreakdownType } from '../services/analytics/service.js';
import { analyticsService } from './wiring.js';

const USAGE = `usage: analytics import-ad-revenue < report.jsonl
       analytics tools | revenue-per-operation | margin-per-account FROM TO
       analytics breakdown TYPE FROM TO DIMENSION[,DIMENSION...]
       analytics sweep
       analytics rate-limit [<number> | default]
       analytics forget-account ACCOUNT
`;

const out = (rows: readonly unknown[]): void => {
  for (const row of rows) process.stdout.write(`${JSON.stringify(row)}\n`);
};

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const [command, ...args] = process.argv.slice(2);
const analytics = analyticsService();
let status = 0;

const fail = (message: string): void => {
  process.stderr.write(message);
  status = 2;
};

/** Two days, in order, or a refusal. */
function windowOf(from: string | undefined, to: string | undefined): readonly [string, string] | undefined {
  const start = from === undefined ? undefined : parseIsoDay(from);
  const end = to === undefined ? undefined : parseIsoDay(to);
  return start === undefined || end === undefined || start > end ? undefined : [start, end];
}

try {
  switch (command) {
    case 'import-ad-revenue': {
      const lines = (await readStdin()).split('\n').filter((line) => line.trim() !== '');
      const rows: AdRevenueRecord[] = [];
      for (const [index, line] of lines.entries()) {
        const row = adRevenueRowOf(line);
        if (row === undefined) {
          fail(`analytics: line ${index + 1} is not a revenue row; nothing was imported\n`);
          break;
        }
        rows.push(row);
      }
      if (status !== 0) break;
      const result = analytics.recordAdRevenue(rows);
      if (result.ok) process.stdout.write(`${rows.length} rows imported\n`);
      else if (result.reason === 'currency') fail('analytics: the report is not in ANALYTICS_REPORTING_CURRENCY; nothing was imported\n');
      else fail('analytics: the report holds a row that cannot be recorded; nothing was imported\n');
      break;
    }
    case 'tools':
    case 'revenue-per-operation':
    case 'margin-per-account': {
      const window = windowOf(args[0], args[1]);
      if (window === undefined) {
        fail(USAGE);
        break;
      }
      const [from, to] = window;
      out(
        command === 'tools'
          ? analytics.toolSummary(from, to)
          : command === 'revenue-per-operation'
            ? analytics.revenuePerOperation(from, to)
            : analytics.marginPerAccount(from, to),
      );
      break;
    }
    case 'breakdown': {
      const [type, from, to, dimensions] = args;
      const window = windowOf(from, to);
      const known = BREAKDOWN_TYPES.find((candidate) => candidate === type);
      if (window === undefined || known === undefined || dimensions === undefined) {
        fail(USAGE);
        break;
      }
      out(analytics.breakdown(known satisfies BreakdownType, window[0], window[1], dimensions.split(',')));
      break;
    }
    case 'sweep':
      out([analytics.sweep()]);
      break;
    case 'rate-limit': {
      // Shown, set, or returned to RATE_LIMIT_ANALYTICS_BATCHES_PER_MINUTE. Written to the
      // store every server process reads on each request, so it holds from the next one.
      const value = args[0];
      if (value === undefined) {
        process.stdout.write(`${analytics.batchLimit()}\n`);
        break;
      }
      const result = analytics.setBatchLimit(value === 'default' ? undefined : Number(value));
      if (result.ok) process.stdout.write(`${result.value}\n`);
      else fail('analytics: rate-limit must be a whole number from 1 to 100000\n');
      break;
    }
    case 'forget-account': {
      const account = args[0] === undefined ? undefined : asAccountRef(args[0]);
      if (account === undefined) {
        fail(USAGE);
        break;
      }
      process.stdout.write(`${analytics.forgetAccount(account)} rows deleted\n`);
      break;
    }
    default:
      fail(USAGE);
  }
} finally {
  analytics.close();
}
process.exit(status);
