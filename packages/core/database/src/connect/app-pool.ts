// What a running app needs besides its pool: one connection beside it, and a check before a call gets a connection.
import { unavailable } from "../transaction/transaction.ts";
import type { Connection, Pool } from "./connect.ts";
import type { Connect } from "./question.ts";

/** Gives nothing when there is nothing to wait for. If it rejects, the call gets no connection and this error. */
export type CheckBeforeUse = () => Promise<void> | undefined;

export interface AppPool extends Pool {
  /**
   * Runs `run` on a connection that takes no place of the pool, so it also works while every place is taken. The connection
   * stays open for the next time. Call it again only when the last call has ended. Aborted, it breaks the connection off.
   */
  useBeside<T>(run: (connection: Connection) => Promise<T>, signal: AbortSignal): Promise<T>;
  /** From now on, `use` asks this first. Without a check, it asks nothing. */
  checkBeforeUse(check: CheckBeforeUse | undefined): void;
}

export function appPoolOver(pool: Pool, connect: Connect): AppPool {
  const stop = new AbortController();
  let kept: Connection | undefined;
  let isUsed = false;
  let check: CheckBeforeUse | undefined;

  const runBeside = async <T>(run: (connection: Connection) => Promise<T>, signal: AbortSignal): Promise<T> => {
    signal.throwIfAborted();
    const connection = kept?.works() ? kept : await connect(signal);
    kept = connection;
    signal.addEventListener("abort", connection.breakOff, { once: true });
    try {
      return await run(connection);
    } finally {
      if (connection.works()) {
        await connection.clean();
      }
      signal.removeEventListener("abort", connection.breakOff);
    }
  };
  return {
    async use(run, signal) {
      const checking = check?.();
      if (checking !== undefined) {
        await checking;
      }
      return pool.use(run, signal);
    },
    async useBeside(run, signal) {
      isUsed = true;
      try {
        return await runBeside(run, AbortSignal.any([signal, stop.signal]));
      } finally {
        isUsed = false;
      }
    },
    checkBeforeUse(next) {
      check = next;
    },
    async close(signal) {
      if (isUsed) {
        stop.abort(unavailable());
      }
      await Promise.all([pool.close(signal), kept?.end()]);
    },
  };
}
