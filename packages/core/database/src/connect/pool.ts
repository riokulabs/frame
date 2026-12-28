// Hands out the connections of a database (RFC 16 rules 4 to 8 and 51).
import {
  beginningOf,
  DatabaseError,
  isAway,
  isFull,
  leavePool,
  type ServerCause,
  unavailable,
} from "../transaction/transaction.ts";
import type { PoolWithSpare } from "./app-pool.ts";
import type { Connection, DatabaseOptions } from "./connect.ts";
import { fairQueue, ownWork, type Place } from "./fair-queue.ts";
import { type Connect, openerFor } from "./opener.ts";
import { questionOver, saidBy } from "./question.ts";
import { spareOver } from "./spare.ts";
import { type Turn, turnOf } from "./turn.ts";

/** Nobody used it for this long, so the server gets it back for others. */
const idleMs = 30_000;
/** For this long, a connection that is being cleaned counts as one that comes in a moment. */
const soonMs = 100;

/** The server was not there, or cannot work now. Another try may go through. A password that is refused stays so. */
const mayPass = (error: DatabaseError) =>
  error.code === "database.unavailable" && (error.cause === undefined || isAway(error.cause) || isFull(error.cause));

/** Says once that the server no longer works, and once that it works again (rule 51). */
function stateOf(onState: DatabaseOptions["onState"]) {
  let works = true;
  let answers = 0;
  // Not at once, and its error goes nowhere: it must not look like one of the call, which may have saved something, and it
  // must not end the process.
  const say = (state: Parameters<NonNullable<typeof onState>>[0]) =>
    void Promise.resolve()
      .then(() => onState?.(state))
      .catch(() => {});
  return {
    answers: () => answers,
    answered() {
      answers += 1;
      if (!works) {
        works = true;
        say({ works });
      }
    },
    /** `before` is what `answers` gave when the call began: a server that answered since then works. */
    failed(before: number, cause: ServerCause | undefined) {
      if (works && answers === before) {
        works = false;
        say({ works, ...(cause === undefined ? {} : { code: String(cause.code) }) });
      }
    },
  };
}

interface Waiting {
  readonly give: (connection: Connection) => void;
  readonly refuse: (error: unknown) => void;
}

/** The connections that nobody uses. The one that was used last goes out first, so those that are not needed grow old. */
function idleOnes(forget: (connection: Connection) => void) {
  const idle = new Map<Connection, NodeJS.Timeout>();
  const takeOut = (connection: Connection) => {
    clearTimeout(idle.get(connection));
    idle.delete(connection);
  };
  return {
    count: () => idle.size,
    add(connection: Connection) {
      const close = () => {
        idle.delete(connection);
        forget(connection);
      };
      idle.set(connection, setTimeout(close, idleMs).unref());
    },
    /** One that still works. The server may have closed others meanwhile. */
    take(): Connection | undefined {
      for (const connection of [...idle.keys()].reverse()) {
        takeOut(connection);
        if (connection.works()) {
          return connection;
        }
        forget(connection);
      }
      return undefined;
    },
    takeAll(): Connection[] {
      const all = [...idle.keys()];
      all.forEach(takeOut);
      return all;
    },
  };
}

/** So many connections at once, if nobody says otherwise. */
export const usualMax = 10;

/** `first` is a connection that works already. Without `triesAgain`, a call that cannot connect fails at once. */
export function poolOver(
  connect: Connect,
  first: Connection,
  { max = usualMax, onState, triesAgain = true }: Pick<DatabaseOptions, "max" | "onState"> & { triesAgain?: boolean },
): PoolWithSpare {
  const [state, stop] = [stateOf(onState), new AbortController()];
  /** Every connection there is, but the one beside the pool. */
  const held = new Set<Connection>();
  /** Without those that broke while their caller is busy with something else, and has not noticed yet. */
  const working = () => [...held].filter((connection) => connection.works()).length;
  const used = new Set<Connection>();
  /** The callers. */
  const waiting = fairQueue<Waiting>(max);
  /** What `close` waits for: the calls, and what happens to a connection after them. */
  const running = new Set<Promise<unknown>>();
  /** Opened, and no transaction began on it yet. */
  const fresh = new WeakSet<Connection>();
  /** How many are being cleaned, and most likely free in a moment. */
  let soon = 0;
  let isClosed = false;

  const track = <T>(work: Promise<T>): Promise<T> => {
    running.add(work);
    const end = () => running.delete(work);
    work.then(end, end);
    return work;
  };
  const drop = (connection: Connection) => {
    held.delete(connection);
    if (connection.works()) {
      void track(connection.end());
    } else if (working() === 0) {
      opener.lost();
    }
    opener.look();
  };
  const idle = idleOnes(drop);
  /** Some may stay free while others wait: those are for a queue that has none. */
  const handOut = () => {
    while (idle.count() > 0 && waiting.hasNext()) {
      const connection = idle.take();
      if (connection === undefined) {
        return; // All of them had broken.
      }
      used.add(connection);
      waiting.next()?.give(connection);
    }
  };
  const give = (connection: Connection) => {
    idle.add(connection);
    handOut();
  };
  const reportRefusal = ({ cause }: DatabaseError) => {
    // While others still work, only a new connection was refused.
    if (used.size === 0) {
      state.failed(state.answers(), cause);
    }
  };
  const opener = openerFor({
    connect,
    max,
    triesAgain,
    wanted: () => waiting.wanted() - soon,
    held: working,
    onOpen(connection) {
      held.add(connection);
      fresh.add(connection);
      give(connection);
    },
    onFail(error) {
      if (!triesAgain || !mayPass(error)) {
        reportRefusal(error);
        for (const one of waiting.clear()) {
          one.refuse(error);
        }
      }
    },
  });
  held.add(first);
  idle.add(first);

  const take = async (signal: AbortSignal, place: Place): Promise<Connection> => {
    signal.throwIfAborted();
    const failure = opener.failure();
    const { promise, resolve, reject } = Promise.withResolvers<Connection>();
    let isServed = false;
    const own: Waiting = {
      give(connection) {
        isServed = true;
        resolve(connection);
      },
      refuse: reject,
    };
    waiting.add(own, place);
    handOut();
    if (isServed) {
      return promise;
    }
    if (failure?.isPausing && !mayPass(failure.error)) {
      waiting.remove(own, place);
      reportRefusal(failure.error);
      throw failure.error; // Without a try for each caller: a password that is refused stays so.
    }
    const leave = () => {
      waiting.remove(own, place);
      reject(signal.reason);
    };
    signal.addEventListener("abort", leave, { once: true });
    if (held.size > 0 && working() === 0) {
      opener.lost(); // All broke, and no caller has noticed yet.
    }
    opener.look();
    return promise.finally(() => signal.removeEventListener("abort", leave));
  };

  /** Nothing if it would have to wait. */
  const takeNow = (place: Place): Connection | undefined => {
    if (idle.count() === 0 || waiting.hasNext()) {
      return undefined;
    }
    let got: Connection | undefined;
    const own: Waiting = {
      give(connection) {
        got = connection;
      },
      refuse() {},
    };
    waiting.add(own, place);
    handOut();
    if (got === undefined) {
      waiting.remove(own, place);
    }
    return got;
  };

  const clean = async (connection: Connection): Promise<void> => {
    let counts = 1;
    soon += counts;
    const noLonger = () => {
      soon -= counts;
      counts = 0;
    };
    const late = setTimeout(() => {
      noLonger();
      opener.look();
    }, soonMs).unref();
    await connection.clean();
    clearTimeout(late);
    noLonger();
  };
  /** Its caller has the answer already, and does not wait for this. */
  const giveBack = async (connection: Connection, place: Place): Promise<void> => {
    used.delete(connection);
    if (connection.works()) {
      state.answered();
      await clean(connection);
    }
    waiting.release(place);
    if (connection.works()) {
      give(connection);
    } else {
      drop(connection);
      handOut();
    }
  };

  /** Runs `run`, and again with another connection when one broke before its transaction began (rule 6). */
  const withOne = async <T>(
    run: (connection: Connection) => Promise<T>,
    turn: Turn,
    before: number,
    first: Place,
  ): Promise<T> => {
    for (let place = first; ; place = { ...first, isFurther: true }) {
      const connection = await take(turn.signal, place);
      const isFresh = fresh.delete(connection);
      try {
        turn.signal.throwIfAborted(); // It gave up in the moment in which it got one.
        turn.hold();
        return await run(connection);
      } catch (error) {
        const broke = beginningOf(error);
        if (broke === undefined || !(error instanceof DatabaseError)) {
          throw error;
        }
        if (broke === "hung" || !turn.retry(error)) {
          state.failed(before, error.cause);
          throw error;
        }
        if (isFresh) {
          opener.failed(error);
        }
      } finally {
        void track(giveBack(connection, place));
      }
    }
  };

  const spare = spareOver(connect);
  const asking = {
    ask: questionOver(spare),
    known: () => {
      const failure = opener.failure();
      return failure && saidBy(failure.error);
    },
  };
  const gaveUp = (error: DatabaseError, before: number, refuse: () => void) => {
    if (error.code === "database.unavailable") {
      state.failed(before, error.cause);
    } else {
      state.answered();
      refuse();
    }
  };
  const call = async <T>(
    run: (connection: Connection) => Promise<T>,
    signal: AbortSignal | undefined,
    place: Place,
  ): Promise<T> => {
    const free = signal?.aborted || isClosed ? undefined : takeNow(place);
    if (free !== undefined) {
      const isFresh = fresh.delete(free);
      try {
        return await run(free);
      } catch (error) {
        if (beginningOf(error) === undefined) {
          leavePool(error);
          throw error;
        }
        if (isFresh && error instanceof DatabaseError) {
          opener.failed(error);
        }
        place = { ...place, isFurther: true };
      } finally {
        void track(giveBack(free, place));
      }
    }
    const before = state.answers();
    const stops = signal === undefined ? [stop.signal] : [stop.signal, signal];
    const isShort = waiting.isCrowded(place);
    const turn = turnOf(asking, stops, { waitedMs: place.waitedMs ?? 0, isShort });
    try {
      return await withOne(run, turn, before, place);
    } catch (error) {
      leavePool(error);
      // Its time was over, and nobody stopped it.
      const isGivenUp = turn.signal.aborted && !stop.signal.aborted && !signal?.aborted;
      if (isGivenUp && error === turn.signal.reason && error instanceof DatabaseError) {
        gaveUp(error, before, () => place.onRefused?.({ isShort, takesTooMuch: waiting.takesTooMuch(place.queue) }));
      }
      throw error;
    } finally {
      turn.end();
    }
  };

  /** Waits for the calls that run, or breaks them off when `signal` is aborted (rule 8). */
  const closeAll = async (signal: AbortSignal | undefined): Promise<void> => {
    const broken = Promise.withResolvers<void>();
    const breakAll = () => {
      stop.abort(unavailable());
      for (const connection of held) {
        connection.breakOff();
      }
      broken.resolve();
    };
    if (signal?.aborted) {
      breakAll();
    }
    signal?.addEventListener("abort", breakAll);
    while (running.size > 0 && !stop.signal.aborted) {
      await Promise.race([Promise.allSettled(running), broken.promise]);
    }
    opener.close();
    await Promise.all([spare.close(), ...idle.takeAll().map((connection) => connection.end())]);
    signal?.removeEventListener("abort", breakAll);
  };
  return {
    async use(run, signal, place = ownWork, isChange = false) {
      if (isClosed) {
        throw unavailable();
      }
      return track(call(run, signal, { ...place, isChange }));
    },
    spare,
    async close(signal) {
      isClosed = true;
      await closeAll(signal);
    },
  };
}
