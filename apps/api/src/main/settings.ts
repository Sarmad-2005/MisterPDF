/**
 * The operator's runtime settings — FR-228, DC-09.
 *
 *   node dist/settings.js conversions-per-ip-per-day 50     set the per-address daily quota
 *   node dist/settings.js conversions-per-ip-per-day default return to RATE_LIMIT_…
 *   node dist/settings.js conversions-per-ip-per-day        show the quota in force
 *
 * Written to the job store, which every process reads on each request, so the change holds
 * from the next request on, with no redeployment and no restart.
 */

import { QUOTA_SETTING } from '../services/jobs/service.js';
import { jobService } from './wiring.js';

const [name, value] = process.argv.slice(2);
const jobs = jobService();
let status = 0;
if (name !== QUOTA_SETTING) {
  process.stderr.write(`usage: settings ${QUOTA_SETTING} [<number> | default]\n`);
  status = 2;
} else if (value === undefined) {
  process.stdout.write(`${jobs.dailyQuota()}\n`);
} else {
  const result = jobs.setDailyQuota(value === 'default' ? undefined : Number(value));
  if (result.ok) process.stdout.write(`${result.value}\n`);
  else {
    process.stderr.write(`settings: ${QUOTA_SETTING} must be a whole number from 1 to 100000\n`);
    status = 2;
  }
}
jobs.close();
process.exit(status);
