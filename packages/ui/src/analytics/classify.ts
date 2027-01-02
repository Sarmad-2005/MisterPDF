/**
 * Device class, browser family, connection class and traffic channel, derived in the
 * browser and reduced to a class before anything is sent — FR-704, FR-705, FR-724.
 *
 * Every function here takes the raw signal — a user agent, a referrer, an effective
 * connection type — and returns one literal from a closed list. The raw signal goes no
 * further than the function: it is not returned, stored, or put in a batch. That is what
 * FR-704 means by "derived at collection time and not stored in raw form", and it matters
 * for FR-724 as much: a full user agent, a screen size and a time zone together identify a
 * browser more often than not.
 *
 * The classifications are deliberately coarse. `mobile`, `tablet`, `desktop` is what the
 * performance budgets are segmented by (PR-01 is measured on a mid-range Android phone); a
 * model name would be more precise and would be a fingerprint.
 */

import {
  isOneOf,
  CONNECTION_CLASSES,
  type BrowserFamily,
  type ConnectionClass,
  type DeviceClass,
  type TrafficChannel,
} from '@misterpdf/core';

/**
 * The browser family a user agent names.
 *
 * Order matters, because every Chromium browser also says `Chrome` and every browser on
 * iOS also says `Safari`: the specific tokens are tested before the general ones.
 */
export function browserFamilyOf(userAgent: string): BrowserFamily {
  if (/SamsungBrowser\//.test(userAgent)) return 'samsung-internet';
  if (/\bEdg(?:e|A|iOS)?\//.test(userAgent)) return 'edge';
  if (/\bOPR\/|\bOpera\b/.test(userAgent)) return 'opera';
  if (/\bFirefox\/|\bFxiOS\//.test(userAgent)) return 'firefox';
  if (/\bChrome\/|\bCriOS\//.test(userAgent)) return 'chrome';
  if (/\bSafari\//.test(userAgent)) return 'safari';
  return 'other';
}

export interface DeviceSignals {
  readonly userAgent: string;
  /** `navigator.userAgentData.mobile`, where the browser has it. */
  readonly mobileHint?: boolean;
  /** `navigator.maxTouchPoints`: an iPad asks for the desktop site and says `Macintosh`. */
  readonly maxTouchPoints?: number;
}

export function deviceClassOf(signals: DeviceSignals): DeviceClass {
  const { userAgent, mobileHint, maxTouchPoints = 0 } = signals;
  if (userAgent === '') return 'unknown';
  if (/\biPad\b|\bTablet\b/.test(userAgent)) return 'tablet';
  if (/\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1) return 'tablet';
  // Android phones say `Mobile`; Android tablets, by convention, do not.
  if (/\bAndroid\b/.test(userAgent)) return /\bMobile\b/.test(userAgent) ? 'mobile' : 'tablet';
  if (mobileHint === true || /\bMobi|\biPhone\b|\biPod\b/.test(userAgent)) return 'mobile';
  return 'desktop';
}

/** The Network Information API's `effectiveType`, where it exists (it does not on Safari). */
export function connectionClassOf(effectiveType: string | undefined): ConnectionClass {
  return isOneOf(CONNECTION_CLASSES, effectiveType) ? effectiveType : 'unknown';
}

/**
 * Search engines and social networks, by the registrable part of the referrer's host.
 *
 * Matched against the end of the host, label by label, so that `news.google.com` is search
 * and `google.example.net` is not. Lists rather than configuration: which sites are search
 * engines is a fact about the web, not a deployment choice, and none of these is fetched.
 */
const SEARCH_HOSTS = [
  'google',
  'bing.com',
  'duckduckgo.com',
  'yahoo.com',
  'yandex',
  'baidu.com',
  'ecosia.org',
  'naver.com',
  'search.brave.com',
];
const SOCIAL_HOSTS = [
  'facebook.com',
  'instagram.com',
  't.co',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'lnkd.in',
  'reddit.com',
  'youtube.com',
  'tiktok.com',
  'pinterest.com',
  'whatsapp.com',
  'telegram.org',
  't.me',
];
const MAIL_HOSTS = ['mail.google.com', 'outlook.live.com', 'mail.yahoo.com'];

/**
 * Does `host` belong to `entry`? An entry without a dot (`google`) matches the label before
 * any country suffix, so `google.com.pk` and `google.co.uk` are both Google.
 */
function hostMatches(host: string, entry: string): boolean {
  if (entry.includes('.')) return host === entry || host.endsWith(`.${entry}`);
  return new RegExp(`(^|\\.)${entry}\\.[a-z]{2,3}(\\.[a-z]{2})?$`).test(host);
}

export interface ChannelSignals {
  /** `document.referrer`. Empty when there was none or the referrer policy withheld it. */
  readonly referrer: string;
  /** The site's own host, so that an internal referrer is recognised. */
  readonly ownHost: string;
  /** The landing URL's `utm_medium`, if the link that brought the visitor carried one. */
  readonly campaignMedium: string | null;
}

/**
 * The channel a visit came from — FR-705.
 *
 * A campaign's own declaration wins over the referrer, because a paid link's referrer is
 * the search engine and would otherwise read as organic. The referrer's host is parsed here
 * and then dropped: a referring URL can carry the visitor's search terms.
 */
export function channelOf(signals: ChannelSignals): TrafficChannel {
  const medium = signals.campaignMedium?.toLowerCase();
  if (medium !== undefined && medium !== '') {
    if (/^(cpc|ppc|paid|paidsearch|paid-search|sem)$/.test(medium)) return 'paid-search';
    if (/^(e-?mail|newsletter)$/.test(medium)) return 'email';
    if (/^(social|social-network|social-media|sm)$/.test(medium)) return 'social';
  }

  let host: string;
  try {
    host = signals.referrer === '' ? '' : new URL(signals.referrer).hostname.toLowerCase();
  } catch {
    host = '';
  }
  if (host === '') return 'direct';
  if (host === signals.ownHost.toLowerCase()) return 'internal';
  if (MAIL_HOSTS.some((entry) => hostMatches(host, entry))) return 'email';
  if (SEARCH_HOSTS.some((entry) => hostMatches(host, entry))) return 'organic-search';
  if (SOCIAL_HOSTS.some((entry) => hostMatches(host, entry))) return 'social';
  return 'referral';
}
