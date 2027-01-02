/**
 * An address submitted in place of a file — FR-207.
 *
 * `{"url": "https://..."}`, as `application/json`, and nothing else: no other key, no other
 * shape, so a body that means something this reader does not understand is refused rather
 * than half-read. What the address may name is not decided here; the job service refuses an
 * address SEC-06's rule does not allow, and the renderer checks every request the page makes.
 * This only makes sure there is one address, of a length a URL can sensibly be.
 */

/**
 * The longest address read, in characters: RFC 9110 §4.1 recommends every party support at
 * least 8,000 octets in a URI, and nothing longer is a page anybody types or pastes.
 */
const MAX_ADDRESS_CHARS = 8_000; // config-exempt: RFC 9110 §4.1's recommended minimum URI length, not a tunable

/** The longest body read: the address, escaped at worst six to one, and the braces around it. */
const MAX_BODY_BYTES = MAX_ADDRESS_CHARS * 6 + 64; // config-exempt: derived from the constant above

/** Is this request's body one address rather than a multipart upload? */
export function isAddressBody(contentType: string | undefined): boolean {
  return contentType !== undefined && /^application\/json\s*(?:;|$)/i.test(contentType);
}

/** The address in the body, or `undefined` if the body is not exactly one address. */
export async function addressIn(body: AsyncIterable<Uint8Array>): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of body) {
    received += chunk.length;
    if (received > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== 'url') return undefined;
  const url = (parsed as { readonly url?: unknown }).url;
  if (typeof url !== 'string') return undefined;
  const address = url.trim();
  return address.length === 0 || address.length > MAX_ADDRESS_CHARS ? undefined : address;
}
