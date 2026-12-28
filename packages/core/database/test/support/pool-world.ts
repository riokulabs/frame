// A pool over a server that is made here, so that no test waits.
import type { TestContext } from "node:test";
import type { Connection } from "../../src/connect/connect.ts";
import { poolOver } from "../../src/connect/pool.ts";
import { unavailable } from "../../src/transaction/errors.ts";

export const isGone = { name: "DatabaseError", code: "database.unavailable" };
type Behaviour =
  | "answers"
  | "hangs"
  | "refuses"
  | { readonly code: string | number }
  /** Until a connection is there, and for cleaning one, in milliseconds. */
  | { readonly slow: number };

/** Of the test that runs. */
let moveClock: (ms: number) => void = () => {};

/** A server whose behaviour a test changes. It counts the connections that are open. */
/** With `isFirst` false, the timers of an earlier world hold for this one too. */
export function world(t: TestContext, max = 2, options: Parameters<typeof poolOver>[2] = {}, isFirst = true) {
  if (isFirst) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let elapsed = 0;
    t.mock.method(performance, "now", () => elapsed);
    moveClock = (ms) => {
      elapsed += ms;
    };
  }
  const open = new Set<Connection>();
  const reports: unknown[] = [];
  /** How often somebody connected, and how often a connection was asked. */
  const seen = { made: 0, asked: 0 };
  let now: Behaviour = "answers";
  /** What the server says to somebody who connects, if a test decides that each time. */
  let decide: (() => Behaviour) | undefined;
  const make = (): Connection => {
    let works = true;
    const breakOff = () => {
      works = false;
      open.delete(connection);
    };
    const connection: Connection = {
      ...{ breakOff, works: () => works, clean: async () => slowly(), end: async () => breakOff() },
      finish: async () => true,
      isAsFound: async () => true,
      query: async () => {
        seen.asked += 1;
        return { rows: [], columns: [], types: [], count: 0 };
      },
    };
    open.add(connection);
    return connection;
  };
  const slowly = () => {
    if (typeof now !== "object" || !("slow" in now)) {
      return undefined;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, now.slow); // Not that of node:timers/promises: it would wait for real.
    return promise;
  };
  const connect = async (signal?: AbortSignal): Promise<Connection> => {
    seen.made += 1;
    now = decide?.() ?? now;
    if (now === "hangs") {
      const { promise, reject } = Promise.withResolvers<never>();
      const connection = make();
      signal?.addEventListener("abort", () => {
        connection.breakOff();
        reject(signal.reason);
      });
      return promise;
    }
    if (now === "answers" || (typeof now === "object" && "slow" in now)) {
      const wait = slowly();
      if (wait !== undefined) {
        await wait;
        signal?.throwIfAborted();
      }
      return make(); // At once if it is not slow, so that whoever counts the connections sees each one.
    }
    throw unavailable(now === "refuses" ? undefined : now);
  };
  const pool = poolOver(connect, make(), { max, onState: (state) => reports.push(state), ...options });
  /** Lets `ms` pass in small steps, so that what waits for a promise goes on in between. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 50) {
      await new Promise(setImmediate);
      moveClock(50);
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
    limit: (next: () => Behaviour) => {
      decide = next;
    },
    set: (next: Behaviour) => {
      now = next;
    },
  };
}
