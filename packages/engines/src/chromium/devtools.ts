/**
 * A minimal client for the browser's remote-debugging protocol, over a pipe.
 *
 * The protocol is JSON messages, each terminated by a NUL byte, written to the browser on
 * file descriptor 3 and read from it on file descriptor 4 when it is started with
 * `--remote-debugging-pipe`. That is the whole transport. It is written here rather than
 * taken from an automation library because the adapter needs a handful of commands and three events,
 * and because a pipe, unlike the usual debugging port, is not something any other process
 * on the host can connect to: a renderer handling hostile markup should not be steerable
 * by whatever else shares its machine.
 *
 * Everything here fails by rejecting with a bare `Error` whose message is a fixed slug.
 * Protocol error messages can quote a URL from the page, so they are dropped, and the
 * adapter's `guarded` turns the rejection into `EngineFailure` in any case.
 */

import type { Readable, Writable } from 'node:stream';

type Params = Readonly<Record<string, unknown>>;

interface Pending {
  readonly resolve: (result: Params) => void;
  readonly reject: (error: Error) => void;
}

interface Incoming {
  readonly id?: number;
  readonly method?: string;
  readonly sessionId?: string;
  readonly params?: Params;
  readonly result?: Params;
  readonly error?: unknown;
}

interface Waiter {
  readonly method: string;
  readonly sessionId: string | undefined;
  readonly resolve: (params: Params) => void;
  readonly reject: (error: Error) => void;
}

interface Listener {
  readonly method: string;
  readonly sessionId: string | undefined;
  readonly handle: (params: Params) => void;
}

const MESSAGE_END = 0;

export class DevToolsPipe {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private waiters: Waiter[] = [];
  private listeners: Listener[] = [];
  private buffered: Buffer = Buffer.alloc(0);
  private closed = false;

  constructor(
    private readonly toBrowser: Writable,
    fromBrowser: Readable,
  ) {
    fromBrowser.on('data', (chunk: Buffer) => this.receive(chunk));
    fromBrowser.on('close', () => this.close());
    fromBrowser.on('error', () => this.close());
  }

  /** Send a command and resolve with its result. Rejects if the browser reports an error. */
  send(method: string, params: Params = {}, sessionId?: string): Promise<Params> {
    if (this.closed) return Promise.reject(new Error('devtools-pipe-closed'));
    const id = this.nextId;
    this.nextId += 1;
    const message = JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) });
    return new Promise<Params>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.toBrowser.write(Buffer.concat([Buffer.from(message, 'utf8'), Buffer.from([MESSAGE_END])]));
    });
  }

  /**
   * Resolve on the next event with this name in this session. Register before sending the
   * command that causes it, or the event can arrive first and be missed.
   */
  next(method: string, sessionId: string | undefined): Promise<Params> {
    if (this.closed) return Promise.reject(new Error('devtools-pipe-closed'));
    return new Promise<Params>((resolve, reject) => {
      this.waiters.push({ method, sessionId, resolve, reject });
    });
  }

  /**
   * Call `handle` for every event with this name in this session, until the returned
   * function is called or the pipe closes. For events that recur — a paused request — where
   * `next` would miss whichever arrived between one wait and the next.
   */
  on(method: string, sessionId: string | undefined, handle: (params: Params) => void): () => void {
    const listener: Listener = { method, sessionId, handle };
    if (!this.closed) this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((candidate) => candidate !== listener);
    };
  }

  private receive(chunk: Buffer): void {
    this.buffered = Buffer.concat([this.buffered, chunk]);
    let end = this.buffered.indexOf(MESSAGE_END);
    while (end !== -1) {
      const text = this.buffered.subarray(0, end).toString('utf8');
      this.buffered = this.buffered.subarray(end + 1);
      this.dispatch(text);
      end = this.buffered.indexOf(MESSAGE_END);
    }
  }

  private dispatch(text: string): void {
    let message: Incoming;
    try {
      message = JSON.parse(text) as Incoming;
    } catch {
      return;
    }
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id);
      if (pending === undefined) return;
      this.pending.delete(message.id);
      if (message.error !== undefined) pending.reject(new Error('devtools-command-failed'));
      else pending.resolve(message.result ?? {});
      return;
    }
    if (message.method === undefined) return;
    const matching = this.waiters.filter(
      (waiter) => waiter.method === message.method && waiter.sessionId === message.sessionId,
    );
    this.waiters = this.waiters.filter((waiter) => !matching.includes(waiter));
    for (const waiter of matching) waiter.resolve(message.params ?? {});
    for (const listener of this.listeners) {
      if (listener.method === message.method && listener.sessionId === message.sessionId) {
        listener.handle(message.params ?? {});
      }
    }
  }

  private close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(new Error('devtools-pipe-closed'));
    this.pending.clear();
    for (const waiter of this.waiters) waiter.reject(new Error('devtools-pipe-closed'));
    this.waiters = [];
    this.listeners = [];
  }
}
