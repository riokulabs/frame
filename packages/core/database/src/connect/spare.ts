// One connection beside the pool, for what has to reach the server while every place of the pool is taken.
import { unavailable } from "../transaction/transaction.ts";
import type { Connection } from "./connect.ts";
import type { Connect } from "./opener.ts";

export interface SpareConnection {
  /**
   * Runs `run` on the connection that stays open for the next time. While somebody else uses that one, `run` gets another
   * one, which is closed after it, so nobody waits here. `isNew` says that the server has just answered on it. Whoever
   * leaves something on the connection cleans it. Aborted, it breaks the connection off.
   */
  use<T>(run: (connection: Connection, isNew: boolean) => Promise<T>, signal?: AbortSignal): Promise<T>;
  close(): Promise<void>;
}

export function spareOver(connect: Connect): SpareConnection {
  const stop = new AbortController();
  let kept: Connection | undefined;
  let isUsed = false;

  const runOn = async <T>(
    connection: Connection,
    run: (connection: Connection) => Promise<T>,
    signal: AbortSignal,
  ): Promise<T> => {
    signal.addEventListener("abort", connection.breakOff, { once: true });
    try {
      return await run(connection);
    } finally {
      if (connection !== kept && connection.works()) {
        await connection.end();
      }
      signal.removeEventListener("abort", connection.breakOff);
    }
  };
  return {
    async use(run, given) {
      const signal = given === undefined ? stop.signal : AbortSignal.any([given, stop.signal]);
      signal.throwIfAborted();
      if (isUsed) {
        return runOn(await connect(signal), (connection) => run(connection, true), signal);
      }
      isUsed = true;
      try {
        const isNew = kept?.works() !== true;
        const connection = kept !== undefined && !isNew ? kept : await connect(signal);
        kept = connection;
        return await runOn(connection, () => run(connection, isNew), signal);
      } finally {
        isUsed = false;
      }
    },
    async close() {
      stop.abort(unavailable());
      await kept?.end();
    },
  };
}
