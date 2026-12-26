// The state of a running app (RFC 30 rules 32 to 38). It looks by itself, so it can say since when something is wrong, and
// again at each question.
import type { AppState, StatePart } from "@unpublished/contracts";
import type { LookedAt } from "@unpublished/database";
import type { Log } from "../observe/observe.ts";
import { databaseLook, jobsLook, logLook, numbersLook } from "./parts.ts";
import { WatchedPart, type WatchOptions } from "./watched.ts";

export { type AskedProcess, askProcesses } from "./ask.ts";
export { openStateSocket, type StateSocket } from "./socket.ts";

export interface StateOptions extends WatchOptions {
  readonly everyMs: number;
  /**
   * When the signs of life of this process go out, by `performance.now()`: then, and each `everyMs` after it. The looks go between
   * them, because both use the connection beside the pool, and a full server has no other one.
   */
  readonly signsFrom?: number;
}
export const usualStateOptions: StateOptions = { everyMs: 15_000, answerMs: 5_000, now: Date.now };

export interface StateSources {
  readonly release: string;
  /** Absent in an app without a database. */
  readonly databases?: LookedAt;
  readonly log: Pick<Log, "state">;
}

export interface WatchedState {
  /** Looks at all parts now. Whoever asks while a look goes on gets its answer. */
  ask(): Promise<AppState>;
  /** Call it before the database is closed. Nobody may ask after that. */
  stop(): Promise<void>;
}

/** Looks for the first time at once. It does not keep the program alive. */
export function watchState(
  { release, databases, log }: StateSources,
  options: StateOptions = usualStateOptions,
): WatchedState {
  const parts = {
    ...(databases && {
      database: new WatchedPart(
        databaseLook(databases),
        { status: "unknown", engine: databases.database.engine },
        options,
      ),
      jobs: new WatchedPart(jobsLook(databases, options.answerMs), { status: "unknown" }, options),
    }),
    log: new WatchedPart(logLook(log), { status: "unknown", dropped: 0 }, options),
    numbers: new WatchedPart(numbersLook, { status: "unknown", sending: false }, options),
  };
  let asking: Promise<AppState> | undefined;
  const look = async (): Promise<AppState> => {
    // One after the other, on the same connection.
    const database = await parts.database?.ask();
    const jobs = await parts.jobs?.ask();
    const [ofLog, numbers] = await Promise.all([parts.log.ask(), parts.numbers.ask()]);
    const found = { ...(database && { database }), ...(jobs && { jobs }), log: ofLog, numbers };
    return { status: wholeOf(Object.values(found)), release, ...found };
  };
  const ask = () => {
    asking ??= look().finally(() => {
      asking = undefined;
    });
    return asking;
  };
  let timer = setTimeout(() => {
    void ask();
    timer = setInterval(ask, options.everyMs).unref();
  }, untilFirst(options)).unref();
  void ask();
  return {
    ask,
    async stop() {
      clearTimeout(timer); // Also of an interval.
      await Promise.all(Object.values(parts).map((part) => part.stop()));
    },
  };
}

/** Until the middle between two signs of life. */
function untilFirst({ everyMs, signsFrom }: StateOptions): number {
  return signsFrom === undefined ? everyMs : everyMs - ((performance.now() - signsFrom + everyMs / 2) % everyMs);
}

function wholeOf(parts: readonly StatePart[]): StatePart["status"] {
  const has = (status: StatePart["status"]) => parts.some((part) => part.status === status);
  if (has("problem")) {
    return "problem";
  }
  return has("unknown") ? "unknown" : "ok";
}
