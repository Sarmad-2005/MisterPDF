/**
 * A request body as pieces, read on demand.
 *
 * Not `for await (const chunk of request)`: leaving that loop early destroys the request,
 * and with it the socket the refusal was about to be written to — so an oversized upload
 * would be answered with a dropped connection instead of FR-221's message stating the
 * limit. Reading with `read()` instead means stopping is just not asking for more; the
 * route then answers and lets the rest of the body drain.
 */

import type { Readable } from 'node:stream';

export async function* chunksOf(stream: Readable): AsyncGenerator<Buffer, void, undefined> {
  for (;;) {
    const chunk = stream.read() as Buffer | null;
    if (chunk !== null) {
      yield chunk;
      continue;
    }
    if (stream.readableEnded) return;
    if (stream.destroyed) throw new Error('aborted');
    const ended = await new Promise<boolean>((resolve) => {
      const settle = (value: boolean) => () => {
        stream.off('readable', readable);
        stream.off('end', end);
        stream.off('close', close);
        stream.off('error', close);
        resolve(value);
      };
      const readable = settle(false);
      const end = settle(true);
      const close = settle(true);
      stream.once('readable', readable);
      stream.once('end', end);
      stream.once('close', close);
      stream.once('error', close);
    });
    if (ended && !stream.readableEnded) throw new Error('aborted');
    if (ended) return;
  }
}
