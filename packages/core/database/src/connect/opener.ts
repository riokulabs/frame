// Opens the connections of a pool: as many as callers wait for, and slowly when the server is away or full. No caller opens
// one in its own time, so a slow server still gets connections, and one that comes back is not asked by everybody at once.
import type { DatabaseError } from "../transaction/transaction.ts";
import type { Connection } from "./connect.ts";

export type Connect = (signal: AbortSignal) => Promise<Connection>;

/** The limit of the pause after a failed try. It doubles with each one. */
const [shortestMs, longestMs] = [100, 5000];
/**
 * After an outage, a process has one connection for this long. By then every other process has had its try too, because no
 * pause is longer. Otherwise the first ones back could take all that the server allows.
 */
const aloneMs = longestMs;
const doublesMs = 1000;

export interface OpenerOptions {
  readonly connect: Connect;
  readonly max: number;
  /** How many callers wait for a connection that nobody else will give them. */
  readonly wanted: () => number;
  /** How many connections there are. */
  readonly held: () => number;
  readonly onOpen: (connection: Connection) => void;
  readonly onFail: (error: DatabaseError) => void;
  /** Without it, whoever waits has rules of its own for a server that is away. So there is no pause either. */
  readonly triesAgain: boolean;
}

export interface Opener {
  /** Begins what is needed now. Called whenever a caller waits or a connection is gone. */
  look(): void;
  /** A new connection broke before anybody could use it. That counts as a failed try. */
  failed(error: DatabaseError): void;
  /** The last connection broke. The server may be away, although no try has failed yet. */
  lost(): void;
  /** What the last try said, as long as tries fail. `isPausing`: the next one has to wait. */
  failure(): { readonly error: DatabaseError; readonly isPausing: boolean } | undefined;
  close(): void;
}

export function openerFor({ connect, max, wanted, held, onOpen, onFail, triesAgain }: OpenerOptions): Opener {
  const tries = new Set<AbortController>();
  /** From the first sign that the server is away until a connection opens. No `error`: no try has failed yet. */
  let away: { error?: DatabaseError; limitMs: number; pause: NodeJS.Timeout | undefined } | undefined;
  /** How many connections there may be now. Less than `max` only after an outage. */
  let most = max;
  let growing: NodeJS.Timeout | undefined;
  let isClosed = false;

  const isNeeded = () => {
    if (away !== undefined) {
      // By the clock, also while an older try still waits: a server can take it and never say a word. Without a connection,
      // two tries take one place, so that this holds for a pool of one too.
      return away.pause === undefined && wanted() > 0 && (held() === 0 || held() + tries.size < max);
    }
    return wanted() > tries.size && held() + tries.size < most;
  };
  const look = () => {
    while (!isClosed && isNeeded()) {
      begin();
    }
  };
  const pauseAfterTry = (state: NonNullable<typeof away>) => {
    clearTimeout(state.pause);
    state.pause = setTimeout(
      () => {
        state.pause = undefined;
        look();
      },
      state.limitMs * (0.5 + Math.random() / 2),
    ).unref();
    state.limitMs = Math.min(state.limitMs * 2, longestMs);
  };
  /** But the oldest `kept`: they are the nearest to an answer of a slow server. */
  const giveUpAll = (kept: number) => {
    for (const one of [...tries].slice(kept)) {
      one.abort();
      tries.delete(one);
    }
  };
  const begin = () => {
    if (away !== undefined) {
      if (held() === 0) {
        giveUpAll(1);
      }
      pauseAfterTry(away);
    }
    const own = new AbortController();
    tries.add(own);
    connect(own.signal).then(
      (connection) => {
        tries.delete(own);
        if (own.signal.aborted) {
          void connection.end(); // It was ready in the moment in which the try was given up.
        } else {
          opened(connection);
        }
      },
      (error: DatabaseError) => {
        tries.delete(own);
        if (!own.signal.aborted) {
          failed(error);
        }
      },
    );
  };
  const failed = (error: DatabaseError) => {
    if (!triesAgain) {
      return onFail(error);
    }
    if (away === undefined) {
      away = { limitMs: shortestMs, pause: undefined };
      pauseAfterTry(away);
    }
    away.error = error;
    if (held() === 0) {
      giveUpAll(2); // Many can have begun at once, before anybody knew.
    }
    onFail(error);
    look();
  };
  const opened = (connection: Connection) => {
    if (away !== undefined && held() === 0) {
      beginWithOne();
    }
    clearTimeout(away?.pause);
    away = undefined;
    onOpen(connection);
    look();
  };
  const beginWithOne = () => {
    most = 1;
    clearTimeout(growing);
    growing = setTimeout(grow, aloneMs).unref();
    giveUpAll(0);
  };
  const grow = () => {
    most = Math.min(most * 2, max);
    growing = most < max ? setTimeout(grow, doublesMs).unref() : undefined;
    look();
  };
  return {
    look,
    failed,
    lost() {
      if (triesAgain) {
        away ??= { limitMs: shortestMs, pause: undefined };
      }
    },
    failure: () => away?.error && { error: away.error, isPausing: away.pause !== undefined },
    close() {
      isClosed = true;
      clearTimeout(away?.pause);
      clearTimeout(growing);
      giveUpAll(0);
    },
  };
}
