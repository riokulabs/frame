// Hands out the connections of a database (RFC 16 rules 4 to 8 and 51).
import { setTimeout as pause } from "node:timers/promises";
import {
  beginningOf,
  DatabaseError,
  isAway,
  isFull,
  leavePool,
  type ServerCause,
  unavailable,
} from "../transaction/transaction.ts";
import type { Connection, DatabaseOptions, Pool } from "./connect.ts";
import { placesFor } from "./places.ts";
import { type Connect, questionOver } from "./question.ts";
import { type Turn, turnOf } from "./turn.ts";

/** Between two tries to connect. */
const betweenMs = 100;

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

/** What a pool holds. */
interface Held {
  readonly connect: Connect;
  readonly state: ReturnType<typeof stateOf>;
  readonly idle: Connection[];
  readonly used: Set<Connection>;
  readonly calls: Set<Promise<unknown>>;
  /** Aborted when the calls are broken off. Its reason is what they throw. */
  readonly stop: AbortController;
  readonly triesAgain: boolean;
}

/** Waits for the calls that run, or breaks them off when `signal` is aborted (rule 8). */
async function closeAll({ idle, used, calls, stop }: Held, signal: AbortSignal | undefined): Promise<void> {
  let breakAll = () => {};
  const broken = new Promise<void>((resolve) => {
    breakAll = () => {
      stop.abort(unavailable());
      for (const connection of used) {
        connection.breakOff();
      }
      resolve();
    };
  });
  if (signal?.aborted) {
    breakAll();
  }
  signal?.addEventListener("abort", breakAll);
  await Promise.race([Promise.allSettled(calls), broken]);
  await Promise.all(idle.splice(0).map((connection) => connection.end()));
  signal?.removeEventListener("abort", breakAll);
}

/** One that still works. The server may have closed the others meanwhile. */
function takeIdle(idle: Connection[]): Connection | undefined {
  let connection = idle.pop();
  while (connection?.works() === false) {
    connection = idle.pop();
  }
  return connection;
}

async function giveBack({ state, idle, used }: Held, connection: Connection): Promise<void> {
  if (connection.works()) {
    state.answered();
    await connection.clean();
  }
  used.delete(connection);
  if (connection.works()) {
    idle.push(connection);
  }
}

/** Connects, also when it takes several tries. `before` is what `answers` gave when the call began. */
async function connected({ connect, state, used, triesAgain }: Held, turn: Turn, before: number): Promise<Connection> {
  for (;;) {
    turn.signal.throwIfAborted();
    try {
      return await connect(turn.signal);
    } catch (error) {
      turn.signal.throwIfAborted();
      if (!(error instanceof DatabaseError && mayPass(error) && triesAgain && turn.retry(error))) {
        // While others still work, only this one was refused.
        if (error instanceof DatabaseError && used.size === 0) {
          state.failed(before, error.cause);
        }
        throw error;
      }
    }
    await rest(turn);
  }
}

/** The loop that calls this looks at the signal itself. */
const rest = ({ signal }: Turn) => pause(betweenMs, undefined, { signal }).catch(() => {});

/** Runs `run`, and again with another connection when one broke before its transaction began (rule 6). */
async function withOne<T>(
  held: Held,
  run: (connection: Connection) => Promise<T>,
  turn: Turn,
  before: number,
): Promise<T> {
  for (;;) {
    turn.signal.throwIfAborted();
    const kept = takeIdle(held.idle);
    const connection = kept ?? (await connected(held, turn, before));
    held.used.add(connection);
    turn.hold();
    try {
      return await run(connection);
    } catch (error) {
      const broke = beginningOf(error);
      if (broke === undefined || !(error instanceof DatabaseError)) {
        throw error;
      }
      if (broke === "hung" || !turn.retry(error)) {
        held.state.failed(before, error.cause);
        throw error;
      }
    } finally {
      await giveBack(held, connection);
    }
    if (kept === undefined) {
      await rest(turn);
    }
  }
}

/** `first` is a connection that works already. Without `triesAgain`, a call that cannot connect fails at once. */
export function poolOver(
  connect: Connect,
  first: Connection,
  { max = 10, onState, triesAgain = true }: Pick<DatabaseOptions, "max" | "onState"> & { triesAgain?: boolean },
): Pool {
  const [state, calls, stop] = [stateOf(onState), new Set<Promise<unknown>>(), new AbortController()];
  const held: Held = { connect, state, idle: [first], used: new Set(), calls, stop, triesAgain };
  // Whoever has a place may have one connection. So there are never more of them than places.
  const places = placesFor(max);
  const question = questionOver(connect);
  let isClosed = false;

  const call = async <T>(run: (connection: Connection) => Promise<T>, signal: AbortSignal | undefined): Promise<T> => {
    const before = state.answers();
    const turn = turnOf(question.ask, signal === undefined ? [stop.signal] : [stop.signal, signal]);
    try {
      await places.take(turn.signal);
      try {
        return await withOne(held, run, turn, before);
      } finally {
        places.give();
      }
    } catch (error) {
      leavePool(error);
      // Its time was over, and nobody stopped it.
      const isGivenUp = turn.signal.aborted && !stop.signal.aborted && !signal?.aborted;
      if (isGivenUp && error === turn.signal.reason && error instanceof DatabaseError) {
        if (error.code === "database.unavailable") {
          state.failed(before, error.cause);
        } else {
          state.answered();
        }
      }
      throw error;
    } finally {
      turn.end();
    }
  };
  return {
    async use(run, signal) {
      if (isClosed) {
        throw unavailable();
      }
      const running = call(run, signal);
      calls.add(running);
      return running.finally(() => calls.delete(running));
    },
    async close(signal) {
      isClosed = true;
      await closeAll(held, signal);
      await question.closed();
    },
  };
}
