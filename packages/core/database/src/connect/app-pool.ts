// What a running app needs besides its pool: a check before a call gets a connection.
import { beginPart } from "../trace/trace.ts";
import { faultIn } from "../transaction/transaction.ts";
import type { Connection, Pool } from "./connect.ts";
import { hasBegun, placeOfNow, timeOfNow } from "./place.ts";
import { usualMax } from "./pool.ts";
import type { SpareConnection } from "./spare.ts";

/** Gives nothing when there is nothing to wait for. If it rejects, the call gets no connection and this error. */
export type CheckBeforeUse = () => Promise<void> | undefined;

/** Hears how the pool is doing, without any name. It never throws. */
export interface PoolWatch {
  /** One more call waits for a connection, or one less. */
  waits(by: 1 | -1): void;
  /** One got its connection after so many milliseconds. */
  waited(milliseconds: number): void;
  /** A transaction is run again, because another one was in its way. */
  repeats(): void;
}

export interface PoolWithSpare extends Pool {
  /** The pool asks over this one whether the server answers. */
  readonly spare: SpareConnection;
}

export interface AppPool extends Pool {
  /** So many connections it may open at once, with the one beside the pool. */
  readonly mostConnections: number;
  /** As it stands in a statement, in front of a table. */
  readonly ownSchema: string;
  /**
   * Runs `run` on a connection that takes no place of the pool, so it also works while every place is taken. Aborted, it
   * breaks the connection off.
   */
  useBeside<T>(run: (connection: Connection) => Promise<T>, signal: AbortSignal): Promise<T>;
  /** From now on, `use` asks this first. Without a check, it asks nothing. */
  checkBeforeUse(check: CheckBeforeUse | undefined): void;
}

interface AppPoolOptions extends Pick<AppPool, "ownSchema"> {
  readonly watch?: PoolWatch | undefined;
}
export function appPoolOver(pool: PoolWithSpare, max = usualMax, { watch, ownSchema }: AppPoolOptions): AppPool {
  let check: CheckBeforeUse | undefined;
  return {
    ...{ mostConnections: max + 1, ownSchema },
    async use(run, signal, place = placeOfNow(), isChange = false) {
      const hasWaited = timeOfNow()?.begin("waited");
      const endPart = beginPart({ kind: "waiting", name: "wait for connection" });
      const isServed = watch && waitsIn(watch);
      try {
        const checking = check?.();
        if (checking !== undefined) {
          await checking;
        }
        return await pool.use(
          (connection) => {
            hasWaited?.();
            endPart?.();
            isServed?.(true);
            hasBegun();
            return run(connection);
          },
          signal,
          place,
          isChange,
        );
      } catch (error) {
        endPart?.({ failed: faultIn(error) }); // Whoever has left waited for nothing, and that is no fault.
        throw error;
      } finally {
        hasWaited?.(); // It got none.
        isServed?.(false);
      }
    },
    ...(watch && { onRepeat: () => watch.repeats() }),
    checkBeforeUse(next) {
      check = next;
    },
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

/** Call what it gives when the call has its connection, or gave up. Only the first time counts. */
function waitsIn(watch: PoolWatch): (hasGot: boolean) => void {
  const began = performance.now();
  let isOver = false;
  watch.waits(1);
  return (hasGot) => {
    if (!isOver) {
      isOver = true;
      watch.waits(-1);
      if (hasGot) {
        watch.waited(performance.now() - began);
      }
    }
  };
}
