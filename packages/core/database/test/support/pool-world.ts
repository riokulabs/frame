// A pool over a server that is made here, so that no test waits.
import type { TestContext } from "node:test";
import type { Connection } from "../../src/connect/connect.ts";
import { poolOver } from "../../src/connect/pool.ts";
import { unavailable } from "../../src/transaction/errors.ts";

export const isGone = { name: "DatabaseError", code: "database.unavailable" };
type Behaviour = "answers" | "hangs" | { readonly code: string | number } | "refuses";

/** A server whose behaviour a test changes. It counts the connections that are open. */
export function world(t: TestContext, max = 2, options: Parameters<typeof poolOver>[2] = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const open = new Set<Connection>();
  const reports: unknown[] = [];
  const seen = { made: 0 };
  let now: Behaviour = "answers";
  const make = (): Connection => {
    let works = true;
    const breakOff = () => {
      works = false;
      open.delete(connection);
    };
    const connection: Connection = {
      ...{ breakOff, works: () => works, clean: async () => {}, end: async () => breakOff() },
      query: async () => ({ rows: [], columns: [], types: [], count: 0 }),
    };
    open.add(connection);
    return connection;
  };
  const connect = async (signal?: AbortSignal): Promise<Connection> => {
    seen.made += 1;
    if (now === "hangs") {
      const { promise, reject } = Promise.withResolvers<never>();
      const connection = make();
      signal?.addEventListener("abort", () => {
        connection.breakOff();
        reject(signal.reason);
      });
      return promise;
    }
    if (now === "answers") {
      return make();
    }
    throw unavailable(now === "refuses" ? undefined : now);
  };
  const pool = poolOver(connect, make(), { max, onState: (state) => reports.push(state), ...options });
  /** Lets `ms` pass in small steps, so that what waits for a promise goes on in between. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 50) {
      await new Promise(setImmediate);
      t.mock.timers.tick(50);
    }
    await new Promise(setImmediate);
  };
  const end = Promise.withResolvers<void>();
  /** Takes every connection, and keeps it until `end`. */
  const fill = () => Array.from({ length: max }, () => pool.use(() => end.promise));
  const nothing = async () => {};
  return {
    ...{ pool, make, open, reports, seen, pass, fill, nothing, end: end.resolve },
    set: (next: Behaviour) => {
      now = next;
    },
  };
}
