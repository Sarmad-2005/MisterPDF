/**
 * Reading one file out of a `multipart/form-data` body as it arrives — CI-03, FR-221.
 *
 * Streaming, never buffered: the body is passed on in pieces as it is read, so the size
 * cap is enforced by whoever consumes it, at the byte where the cap is crossed, and an
 * oversized upload is abandoned there rather than held in memory first. Exactly one part is
 * accepted, named `file`; its own name and declared type are read past and never kept,
 * because neither says anything true about the content (FR-220) and a file name is exactly
 * what must not reach a log (INV-6).
 *
 * Throws `MalformedUpload` for anything that is not that shape. The route turns it into an
 * `InvalidInput` refusal; nothing about the body travels with it.
 */

const CRLF = Buffer.from('\r\n');
const HEADER_END = Buffer.from('\r\n\r\n');
const CLOSE = Buffer.from('--');

/** Bounds on the parts of the body that are not the file. */
const MAX_HEADER_BYTES = 8 * 1024; // config-exempt: RFC 7578 part headers are a few hundred bytes
const MAX_PREAMBLE_BYTES = 1024; // config-exempt: browsers and HTTP clients send none

export class MalformedUpload {
  readonly malformed = true;
}

/** The boundary a `multipart/form-data` content type names, or `undefined`. */
export function boundaryOf(contentType: string | undefined): string | undefined {
  if (contentType === undefined) return undefined;
  const [type = '', ...parameters] = contentType.split(';').map((part) => part.trim());
  if (type.toLowerCase() !== 'multipart/form-data') return undefined;
  for (const parameter of parameters) {
    const separator = parameter.indexOf('=');
    if (parameter.slice(0, separator).trim().toLowerCase() !== 'boundary') continue;
    const value = parameter.slice(separator + 1).trim().replace(/^"(.*)"$/, '$1');
    return /^[0-9A-Za-z'()+_,\-./:=? ]{1,70}$/.test(value) && !value.endsWith(' ') ? value : undefined;
  }
  return undefined;
}

/** The field name a part's headers give it. */
function fieldName(headers: string): string | undefined {
  for (const line of headers.split('\r\n')) {
    const [name = '', ...rest] = line.split(':');
    if (name.trim().toLowerCase() !== 'content-disposition') continue;
    const value = rest.join(':');
    const match = /(?:^|;)\s*name="([^"]*)"/i.exec(value) ?? /(?:^|;)\s*name=([^;\s]+)/i.exec(value);
    return match?.[1];
  }
  return undefined;
}

/**
 * The contents of the one part named `file`, in pieces as they arrive. Completes only once
 * the closing boundary has been read; throws `MalformedUpload` for anything else.
 */
export async function* filePart(body: AsyncIterable<Uint8Array>, boundary: string): AsyncGenerator<Buffer, void, undefined> {
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  const keep = delimiter.length + CLOSE.length;
  // The first boundary has no line break before it; adding one makes every boundary alike.
  let buffer: Buffer = Buffer.from(CRLF);
  let state: 'preamble' | 'after-boundary' | 'headers' | 'body' | 'done' = 'preamble';
  let parts = 0;
  let preamble = 0;

  for await (const chunk of body) {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (state === 'preamble') {
        const at = buffer.indexOf(delimiter);
        if (at < 0) {
          preamble += Math.max(0, buffer.length - keep);
          if (preamble > MAX_PREAMBLE_BYTES) throw new MalformedUpload();
          buffer = buffer.subarray(Math.max(0, buffer.length - keep));
          break;
        }
        buffer = buffer.subarray(at + delimiter.length);
        state = 'after-boundary';
      } else if (state === 'after-boundary') {
        if (buffer.length < 2) break;
        if (buffer.subarray(0, 2).equals(CLOSE)) {
          state = 'done';
          break;
        }
        if (!buffer.subarray(0, 2).equals(CRLF)) throw new MalformedUpload();
        if (parts > 0) throw new MalformedUpload();
        buffer = buffer.subarray(2);
        state = 'headers';
      } else if (state === 'headers') {
        const at = buffer.indexOf(HEADER_END);
        if (at < 0) {
          if (buffer.length > MAX_HEADER_BYTES) throw new MalformedUpload();
          break;
        }
        if (fieldName(buffer.subarray(0, at).toString('latin1')) !== 'file') throw new MalformedUpload();
        buffer = buffer.subarray(at + HEADER_END.length);
        parts += 1;
        state = 'body';
      } else if (state === 'body') {
        const at = buffer.indexOf(delimiter);
        if (at < 0) {
          // Everything but what could be the start of a boundary split across chunks.
          const safe = Math.max(0, buffer.length - (delimiter.length - 1));
          if (safe > 0) yield buffer.subarray(0, safe);
          buffer = buffer.subarray(safe);
          break;
        }
        if (at > 0) yield buffer.subarray(0, at);
        buffer = buffer.subarray(at + delimiter.length);
        state = 'after-boundary';
      } else {
        break;
      }
    }
    if (state === 'done') break;
  }
  if (state !== 'done' || parts !== 1) throw new MalformedUpload();
}
