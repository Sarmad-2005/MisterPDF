/**
 * Revenue and cost records — FR-712, FR-713, FR-714, FR-720, FR-724.
 *
 * The figures that say whether a tool pays for itself. FR-712 divides a route's advertising
 * revenue by the operations run on it; FR-714 sets an account's subscription revenue
 * against what its AI usage cost the operator. Neither can be backfilled: an advertising
 * network reports revenue by page for a limited window, and a model provider's invoice says
 * what the month cost in total, not which account spent it. So the records are defined and
 * ingested from the first day, even though the surfaces that produce them — the advertising
 * integration, the Merchant of Record's webhooks and the AI tier — arrive later.
 *
 * These are not browser events and are not subject to consent: they are the operator's own
 * accounts, produced server-side by the services that took the payment or incurred the cost.
 * They are bound by FR-720 all the same, and by the same two mechanisms: fixed shapes of
 * numbers and literals, and `Safe<T>` at the one function that accepts each.
 *
 * ## Money
 *
 * Integer micro-units of one reporting currency, never floating point. A sum of ten thousand
 * `0.1`s in a `number` is not `1000`, and margin is a difference of two large sums, which is
 * exactly where that error shows. Each record names its currency, and the service refuses a
 * record whose currency is not the one it reports in: a margin computed across two currencies
 * is a number with no meaning, and converting is the producer's business because only the
 * producer knows the rate it was paid at.
 *
 * ## Accounts
 *
 * `AccountRef` is the account's opaque identifier and nothing else — never an email address,
 * never a name. FR-724 is about anonymous visitors, who never appear here; an account holder
 * is a natural person by definition, and the record has to be linkable to their account for
 * margin per account to mean anything. What it must not be is linkable to them *without* the
 * accounts database, and `asAccountRef` refuses anything shaped like an address.
 */

import type { Safe } from '../errors/forbidden.js';
import { isOneOf, type AiOperation, type RouteId, type SubscriptionChange } from './vocabulary.js';

declare const accountRefBrand: unique symbol;
declare const isoDayBrand: unique symbol;

/** An account's opaque identifier. Minted only by `asAccountRef`. */
export type AccountRef = string & { readonly [accountRefBrand]: 'account-ref' };

/** A UTC calendar day, `YYYY-MM-DD`. Minted only by `isoDayOf` or `parseIsoDay`. */
export type IsoDay = string & { readonly [isoDayBrand]: 'iso-day' };

/**
 * The shape of an account identifier: letters, digits, `-` and `_`, 8 to 64 of them.
 *
 * Narrow on purpose. It admits any random or sequential identifier an accounts service would
 * issue and refuses an email address (`@`), a file name (`.`) and a person's name (a space).
 */
const ACCOUNT_REF = /^[A-Za-z0-9_-]{8,64}$/;

export function asAccountRef(value: string): AccountRef | undefined {
  return ACCOUNT_REF.test(value) ? (value as AccountRef) : undefined;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC day a time falls on. */
export function isoDayOf(time: number): IsoDay {
  return new Date(time).toISOString().slice(0, 10) as IsoDay;
}

/** A `YYYY-MM-DD` string, if it names a real day. */
export function parseIsoDay(value: string): IsoDay | undefined {
  if (!ISO_DAY.test(value)) return undefined;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) || isoDayOf(time) !== value ? undefined : (value as IsoDay);
}

/**
 * The currencies a record may be stated in.
 *
 * A closed list because a currency field typed `string` is a field anything fits in, and
 * because the list is short: the Merchant of Record settles in a handful, and the model
 * provider bills in one.
 */
export const CURRENCY_CODES = ['USD', 'EUR', 'GBP', 'PKR', 'INR', 'AED', 'SAR'] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];

export const isCurrencyCode = (value: unknown): value is CurrencyCode => isOneOf(CURRENCY_CODES, value);

/**
 * Advertising revenue for one route on one day — FR-712.
 *
 * As the advertising network reports it: per page, per day, after the fact. The route is
 * reduced to a `RouteId` before it is recorded, so a report row for a URL with a query
 * string attached lands on the tool it belongs to, and one for a page that is not a tool
 * lands on `home` or `other`. Revenue per operation is this divided by the completed runs
 * of the same tool on the same days.
 */
export interface AdRevenueRecord {
  readonly day: IsoDay;
  readonly route: RouteId;
  readonly impressions: number;
  readonly revenueMicros: number;
  readonly currency: CurrencyCode;
}

/**
 * The metered cost of one AI operation for one account — FR-714, FR-307.
 *
 * Recorded by the AI tier when the provider answers, with the cost the provider charged for
 * that call. Pages and tokens are carried beside the cost because FR-307 meters by them and
 * a change in the provider's price shows up as a change in cost per token before it shows
 * up anywhere else.
 */
export interface AiUsageRecord {
  readonly day: IsoDay;
  readonly account: AccountRef;
  readonly operation: AiOperation;
  readonly pages: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number;
  readonly currency: CurrencyCode;
}

/**
 * A subscription lifecycle event — FR-713, and the revenue side of FR-714.
 *
 * `amountMicros` is what the Merchant of Record settled for this event, zero where nothing
 * was paid (a trial start, a cancellation). `servicePeriodDays` is how long the payment
 * buys: an annual renewal is a year's revenue on one day, and margin for a month has to
 * count one twelfth of it rather than all of it or none.
 */
export interface SubscriptionRecord {
  readonly day: IsoDay;
  readonly account: AccountRef;
  readonly change: SubscriptionChange;
  readonly amountMicros: number;
  readonly servicePeriodDays: number;
  readonly currency: CurrencyCode;
}

export type LedgerRecord = AdRevenueRecord | AiUsageRecord | SubscriptionRecord;

/**
 * Check a ledger record at the call site — FR-720.
 *
 * The producers of these records are services that will have a file name or a document
 * title in scope (the AI tier is handed extracted text), so the argument goes through
 * `Safe<R>`: an object carrying anything beyond numbers, literals and the two brands above
 * does not compile.
 */
export function ledgerRecord<R extends LedgerRecord>(record: R & Safe<R>): R {
  return record;
}

/** A non-negative safe integer: every count and amount in a ledger record is one. */
export const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
