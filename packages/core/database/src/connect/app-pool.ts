// What a running app needs besides its pool: a check before a call gets a connection.
import type { Connection, Pool } from "./connect.ts";
import { hasBegun, placeOfNow } from "./place.ts";
import { usualMax } from "./pool.ts";
import type { SpareConnection } from "./spare.ts";

/** Gives nothing when there is nothing to wait for. If it rejects, the call gets no connection and this error. */
export type CheckBeforeUse = () => Promise<void> | undefined;

export interface PoolWithSpare extends Pool {
  /** The pool asks over this one whether the server answers. */
  readonly spare: SpareConnection;
}

export interface AppPool extends Pool {
  /** So many connections it may open at once, with the one beside the pool. */
  readonly mostConnections: number;
  /**
   * Runs `run` on a connection that takes no place of the pool, so it also works while every place is taken. Aborted, it
   * breaks the connection off.
   */
  useBeside<T>(run: (connection: Connection) => Promise<T>, signal: AbortSignal): Promise<T>;
  /**
   * From now on, `use` asks `check` first. Without one, it asks nothing. `isLate` says whether the answer of `check` is too
   * old by now, for a transaction that has just begun: the process can have stood still in between.
   */
  checkBeforeUse(check: CheckBeforeUse | undefined, isLate?: () => boolean): void;
}

export function appPoolOver(pool: PoolWithSpare, max = usualMax): AppPool {
  let check: CheckBeforeUse | undefined;
  let isLate: (() => boolean) | undefined;
  return {
    mostConnections: max + 1,
    async use(run, signal, place = placeOfNow()) {
      const checking = check?.();
      if (checking !== undefined) {
        await checking;
      }
      return pool.use(
        (connection) => {
          hasBegun();
          return run(connection);
        },
        signal,
        place,
      );
    },
    checkBeforeUse(next, nextIsLate) {
      check = next;
      isLate = nextIsLate;
    },
    isLate: () => isLate?.() ?? false,
    useBeside: (run, signal) =>
      pool.spare.use(async (connection) => {
        try {
          return await run(connection);
        } finally {
          if (connection.works()) {
            await connection.clean();
          }
        }
      }, signal),
    close: pool.close,
  };
}
