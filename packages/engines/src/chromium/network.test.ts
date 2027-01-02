/**
 * The browser's own network is closed whatever the allowlist says: the allowlist is
 * `egress.ts`'s, and nothing reaches the browser's network stack that the guard decided.
 */

import { describe, expect, it } from 'vitest';

import { CLOSED_NETWORK } from './network.js';

const switchNamed = (name: string): string =>
  CLOSED_NETWORK.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';

describe('CLOSED_NETWORK', () => {
  it('sends everything through a proxy that does not exist, loopback included', () => {
    expect(switchNamed('--proxy-server')).toMatch(/\.invalid:/);
    expect(switchNamed('--proxy-bypass-list')).toBe('<-loopback>');
  });

  it('resolves no name at all, so nothing is bypassed or pinned', () => {
    expect(switchNamed('--host-resolver-rules')).toBe('MAP * ~NOTFOUND');
  });

  it('keeps WebRTC off the network', () => {
    expect(CLOSED_NETWORK).toContain('--force-webrtc-ip-handling-policy=disable_non_proxied_udp');
  });
});
