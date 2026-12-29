/**
 * The browser switches that enforce the allowlist, with resolution decided by the test.
 */

import { describe, expect, it } from 'vitest';

import { allowlistOf } from '../capabilities/address-policy.js';
import { networkSwitches, type Resolve } from './network.js';

const answers: Readonly<Record<string, readonly string[]>> = {
  'public.example': ['93.184.216.34'], // config-exempt: SEC-06 test case, a resolution answer nothing connects to
  'six.example': ['2606:4700::1111'],
  'rebinding.example': ['93.184.216.34', '10.0.0.1'], // config-exempt: SEC-06 test case, a resolution answer nothing connects to
  'internal.example': ['169.254.169.254'], // config-exempt: SEC-06 test case, a resolution answer nothing connects to
};

const resolve: Resolve = (host) => {
  const found = answers[host];
  return found === undefined ? Promise.reject(new Error('not-found')) : Promise.resolve(found);
};

const switchNamed = (switches: readonly string[], name: string): string =>
  switches.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';

describe('networkSwitches', () => {
  it('sends everything through a proxy that does not exist, loopback included', async () => {
    const switches = await networkSwitches(allowlistOf([]), resolve);
    expect(switchNamed(switches, '--proxy-server')).toMatch(/\.invalid:/);
    expect(switchNamed(switches, '--proxy-bypass-list')).toBe('<-loopback>');
    expect(switchNamed(switches, '--host-resolver-rules')).toBe('MAP * ~NOTFOUND');
    expect(switches).toContain('--force-webrtc-ip-handling-policy=disable_non_proxied_udp');
  });

  it('lets an allowlisted host with only public addresses through, pinned to one of them', async () => {
    const switches = await networkSwitches(allowlistOf(['public.example', 'six.example']), resolve);
    expect(switchNamed(switches, '--proxy-bypass-list')).toBe('<-loopback>;public.example;six.example');
    expect(switchNamed(switches, '--host-resolver-rules')).toBe(
      'MAP public.example 93.184.216.34, MAP six.example [2606:4700::1111], MAP * ~NOTFOUND',
    );
  });

  it.each([
    ['one of whose addresses is private', 'rebinding.example'],
    ['that resolves only to a metadata address', 'internal.example'],
    ['that does not resolve', 'missing.example'],
    ['that is loopback by name', 'localhost'],
    ['that is a private address literal', '10.0.0.1'], // config-exempt: SEC-06 test case, a resolution answer nothing connects to
  ])('drops an allowlisted host %s', async (_case, host) => {
    const switches = await networkSwitches(allowlistOf([host]), resolve);
    expect(switchNamed(switches, '--proxy-bypass-list')).toBe('<-loopback>');
    expect(switchNamed(switches, '--host-resolver-rules')).toBe('MAP * ~NOTFOUND');
  });

  it('lets a public address literal through without resolving it', async () => {
    const switches = await networkSwitches(allowlistOf(['93.184.216.34']), resolve); // config-exempt: SEC-06 test case, a resolution answer nothing connects to
    expect(switchNamed(switches, '--proxy-bypass-list')).toBe('<-loopback>;93.184.216.34');
  });
});
