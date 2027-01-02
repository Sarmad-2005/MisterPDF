/**
 * The browser's own network, closed entirely — SEC-06, behind `egress.ts`.
 *
 * The browser fetches nothing itself. Every request a page makes is paused over the
 * remote-debugging pipe and made, or refused, by `egress.ts` in the adapter; and the job
 * container the browser runs in has no network to make one on (FR-227). These switches are
 * a third wall behind those two, there for the day either is weakened — a container started
 * with a network, or a request the interception did not see, such as one from a process
 * the browser starts that the pipe is not attached to:
 *
 *   - **Every destination goes through a proxy that does not exist.** Loopback is removed
 *     from the browser's implicit bypass list, or `127.0.0.1` would be the way round.
 *   - **Name resolution answers nothing.** Every name resolves to "not found".
 *   - **WebRTC may not send UDP outside the proxy**, which is to say at all.
 *
 * Nothing is bypassed and nothing is mapped, allowlisted hosts included: a request that
 * reaches the browser's network stack is by definition one the guard did not decide, and
 * the right answer to it is failure.
 */

/**
 * Where requests are sent. `.invalid` never resolves (RFC 6761), and the resolver rules
 * below answer nothing for it in any case, so the connection fails at once rather than
 * after a timeout.
 */
const NOWHERE = 'nowhere.invalid:9'; // config-exempt: a reserved name that cannot resolve, RFC 6761

/** The browser switches that close its network. The same for every launch. */
export const CLOSED_NETWORK: readonly string[] = Object.freeze([
  `--proxy-server=${NOWHERE}`,
  '--proxy-bypass-list=<-loopback>',
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
]);
