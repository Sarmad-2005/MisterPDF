/**
 * SEC-06's rule, tested without a browser: allowlisted by exact name, and never private.
 */

import { describe, expect, it } from 'vitest';

import { allowlistOf, isPrivateAddress, isPrivateHost, refusalFor } from './address-policy.js';

const allowlist = allowlistOf(['Example.com.', 'cdn.example.com', '93.184.216.34', '', '[2606:4700::1111]']); // config-exempt: SEC-06 test case, an address the policy is asserted to judge

describe('refusalFor', () => {
  it.each([
    ['https://example.com/report', undefined], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://EXAMPLE.com:8080/', undefined], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['https://cdn.example.com/x.css', undefined], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://93.184.216.34/', undefined], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://[2606:4700::1111]/', undefined], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['https://www.example.com/', 'not-allowlisted'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['https://example.com.evil.test/', 'not-allowlisted'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['https://other.test/', 'not-allowlisted'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['ftp://example.com/', 'not-a-web-address'],
    ['file:///etc/passwd', 'not-a-web-address'],
    ['javascript:alert(1)', 'not-a-web-address'],
    ['https://user:pass@example.com/', 'not-a-web-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['not a url', 'not-a-web-address'],
    ['http://localhost/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://api.localhost/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://127.0.0.1/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    // The URL parser normalises these spellings of loopback before the check sees them.
    ['http://0x7f.1/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://2130706433/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://017700000001/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://169.254.169.254/latest/meta-data/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://[::1]/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://[::ffff:10.0.0.1]/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    ['http://[fd00::1]/', 'private-address'], // config-exempt: SEC-06 test case, an address the policy is asserted to judge
  ])('%s → %s', (url, expected) => {
    expect(refusalFor(url, allowlist)).toBe(expected);
  });

  it('refuses everything when the allowlist is empty', () => {
    expect(refusalFor('https://example.com/', allowlistOf([]))).toBe('not-allowlisted'); // config-exempt: SEC-06 test case, an address the policy is asserted to judge
  });
});

describe('isPrivateAddress', () => {
  it.each([
    '0.0.0.0', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '10.1.2.3', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '100.64.0.1', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '127.0.0.1', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '169.254.169.254', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '172.16.0.1', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '172.31.255.255', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '192.168.1.1', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '198.18.0.1', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '224.0.0.1', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '255.255.255.255', // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '64:ff9b::a00:1',
    '2001:db8::1',
  ])('treats %s as private', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(['93.184.216.34', '172.32.0.1', '8.8.8.8', '2606:4700::1111', '::ffff:8.8.8.8'])( // config-exempt: SEC-06 test case, an address the policy is asserted to judge
    'treats %s as public',
    (address) => {
      expect(isPrivateAddress(address)).toBe(false);
    },
  );

  it('does not judge a name, which only resolution can', () => {
    expect(isPrivateAddress('example.com')).toBe(false);
    expect(isPrivateHost('example.com')).toBe(false);
    expect(isPrivateHost('LOCALHOST.')).toBe(true);
  });
});
